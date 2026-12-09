import { Context, Effect, Layer } from 'effect';
import type { CashEvent, ImportSummary, PortfolioData } from '../../shared/types.ts';
import { isFioCashCsv, parseFioBalances, parseFioCash, parseFioCsv } from '../../src/lib/fioCsv.ts';
import { isoLocal } from '../../src/lib/portfolio.ts';
import { notFioReason } from '../../src/lib/portfolioImport.ts';
import { defaultAction, parseYahooSymbol } from '../../src/lib/watchlist.ts';
import { parseChart } from '../../src/lib/yahoo.ts';
import { ApiError } from '../api.ts';
import type { FetchResult } from '../store/portfolio.ts';
import { Db } from './Db.ts';
import { singleFlight } from './singleFlight.ts';
import { Yahoo } from './Yahoo.ts';

const PARALLEL = 4;
type RefreshResult = { unknown: string[]; failed: string[] };

/** `range=max` quietly returns monthly bars; an explicit window from 1970 keeps them daily. */
const FULL = () => `period1=0&period2=${Math.floor(Date.now() / 1000)}&events=split`;

/** The portfolio: trades and cash from the database, prices from Yahoo (cached), Fio imports. */
export class Portfolio extends Context.Service<
  Portfolio,
  {
    /** Everything the page needs, from the cache only (fast, works offline). */
    readonly data: Effect.Effect<PortfolioData, ApiError>;
    /** Fetches stale symbols (or all with `force`) from Yahoo; a failed fetch keeps the cache. */
    refresh(symbols: string[], options?: { force?: boolean }): Effect.Effect<RefreshResult, ApiError>;
    refreshAll(options?: { force?: boolean }): Effect.Effect<RefreshResult, ApiError>;
    /** Starts a background refresh unless one is already running. */
    readonly refreshInBackground: Effect.Effect<void>;
    importCsv(text: string, options: { force: boolean }): Effect.Effect<ImportSummary, ApiError>;
    addManualCash(c: Omit<CashEvent, 'id'>): Effect.Effect<number, ApiError>;
    deleteManualCash(id: number): Effect.Effect<void, ApiError>;
    /** Adds a stock to the watchlist from a Yahoo link or ticker, once Yahoo knows it and has a price. */
    addWatch(input: string): Effect.Effect<number, ApiError>;
    markWatchDone(id: number): Effect.Effect<void, ApiError>;
  }
>()('warren/Portfolio') {
  static readonly layer = Layer.effect(
    Portfolio,
    Effect.gen(function* () {
      const db = yield* Db;
      const yahoo = yield* Yahoo;
      const store = db.portfolio;

      const refreshOne = Effect.fn('Portfolio.refreshOne')(function* (symbol: string) {
        // a symbol whose splits were never read gets one full fetch (history from before splits were stored)
        const last = (yield* db.run(() => store.splitsChecked(symbol)))
          ? yield* db.run(() => store.lastClose(symbol))
          : undefined;
        const from = last ? Math.floor((Date.parse(`${last}T00:00:00Z`) - 7 * 86_400_000) / 1000) : 0;
        const r = yield* yahoo.chart(
          symbol,
          last ? `period1=${from}&period2=${Math.floor(Date.now() / 1000)}&events=split` : FULL(),
        );
        if (r.kind !== 'ok') return r.kind;
        const d = parseChart(r.json);
        if (!d) return 'unknown';
        if (last && (yield* db.run(() => store.historyMoved(symbol, d.closes)))) {
          // Yahoo re-adjusted the history (a split): take all of it again
          const all = yield* yahoo.chart(symbol, FULL());
          const full = all.kind === 'ok' ? parseChart(all.json) : null;
          if (!full) return 'failed';
          yield* db.run(() => store.store(symbol, full, true));
          return 'ok';
        }
        yield* db.run(() => store.store(symbol, d, !last));
        return 'ok';
      });

      const refresh = Effect.fn('Portfolio.refresh')(function* (
        symbols: string[],
        options?: { force?: boolean },
      ) {
        const todo = yield* db.run(() => store.due(symbols, options?.force ?? false));
        const results = yield* Effect.forEach(
          todo,
          (symbol) =>
            refreshOne(symbol).pipe(
              Effect.tap((r: FetchResult) => db.run(() => store.recordAttempt(symbol, r))),
              Effect.map((r) => [symbol, r] as const),
            ),
          { concurrency: PARALLEL },
        );
        return {
          unknown: results.filter(([, r]) => r === 'unknown').map(([s]) => s),
          failed: results.filter(([, r]) => r === 'failed').map(([s]) => s),
        };
      });

      const refreshAll = (options?: { force?: boolean }) =>
        db.run(() => store.neededSymbols()).pipe(Effect.flatMap((symbols) => refresh(symbols, options)));

      const background = yield* singleFlight(
        refreshAll().pipe(Effect.catch((e) => Effect.logWarning('Background price refresh failed', e.error))),
      );

      /** The cash export ("Peníze"): its balances replace the stored ones (only the latest matters). */
      const importFioBalances = (text: string) =>
        Effect.gen(function* () {
          const parsed = parseFioBalances(text);
          if (!parsed) return yield* new ApiError({ error: 'V souboru nejsou žádné zůstatky.' });
          yield* db.run(() => store.saveFioBalances(parsed));
          return {
            imported: 0,
            cash: 0,
            unknown: [],
            failed: [],
            balances: parsed.balances,
          } satisfies ImportSummary;
        });

      /**
       * The Fio e-Broker export (see the fio-ebroker-export skill): exact prices, fees and exchange rates.
       * Its trades replace every Fio trade and its dividends / taxes / fees every Fio cash row — each part
       * only when the file has some, so a trades-only export keeps the dividends and the other way round.
       */
      const importFio = (text: string, force: boolean) =>
        Effect.gen(function* () {
          const trades = parseFioCsv(text);
          const cash = parseFioCash(text);
          if (trades.length === 0 && cash.length === 0)
            return yield* new ApiError({ error: 'V souboru nejsou žádné obchody ani dividendy.' });
          // trades and cash rows each replace what is stored: a file that looks cut short is refused
          if (!force) {
            const refuse = yield* db.run(() => store.importGuard(trades, cash));
            if (refuse) return yield* new ApiError({ error: refuse });
          }
          const { unknown, failed } = yield* refresh([...new Set(trades.map((t) => t.symbol))]);
          yield* db.run(() => store.replaceFio(trades, cash));
          return { imported: trades.length, cash: cash.length, unknown, failed } satisfies ImportSummary;
        });

      return Portfolio.of({
        data: db.run(() => ({ ...store.portfolioData(), watchlist: db.watchlist.list(), watchlistNotes: db.watchlist.notes() })),
        refresh,
        refreshAll,
        refreshInBackground: background.kick,
        importCsv: Effect.fn('Portfolio.importCsv')(function* (text: string, { force }: { force: boolean }) {
          // anything but a Fio e-Broker export (e.g. the old Yahoo portfolio CSV) is turned away
          const reason = notFioReason(text);
          if (reason) return yield* new ApiError({ error: reason });
          return yield* isFioCashCsv(text) ? importFioBalances(text) : importFio(text, force);
        }),
        addWatch: Effect.fn('Portfolio.addWatch')(function* (input: string) {
          const symbol = parseYahooSymbol(input);
          if (!symbol) return yield* new ApiError({ error: 'Vlož odkaz z Yahoo Finance nebo ticker.' });
          // refused before Yahoo is asked, so a duplicate doesn't wait for the network
          if ((yield* db.run(() => db.watchlist.openSymbols())).includes(symbol))
            return yield* new ApiError({ error: `${symbol} už na watchlistu je.` });
          const { unknown, failed } = yield* refresh([symbol], { force: true });
          if (unknown.includes(symbol)) return yield* new ApiError({ error: `Yahoo symbol ${symbol} nezná.` });
          if (failed.includes(symbol))
            return yield* new ApiError({ error: 'Yahoo teď neodpovídá, zkus to za chvíli.' });
          const held = (yield* db.run(() => store.heldSymbols())).includes(symbol);
          return yield* db.run(() => db.watchlist.add(symbol, defaultAction(held), isoLocal(new Date())));
        }),
        markWatchDone: (id) => db.run(() => db.watchlist.markDone(id, isoLocal(new Date()))),
        addManualCash: (c) => db.run(() => store.addManualCash(c)),
        deleteManualCash: (id) =>
          db
            .run(() => store.deleteManualCash(id))
            .pipe(
              Effect.flatMap((deleted) =>
                deleted
                  ? Effect.void
                  : Effect.fail(new ApiError({ error: 'Smazat jde jen ručně přidaný řádek.' })),
              ),
            ),
      });
    }),
  );
}
