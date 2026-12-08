import { Config, Context, Effect, Layer, Option, Redacted, Schema } from 'effect';
import type { T212Status } from '../../shared/types.ts';
import {
  dividendsToCash,
  fillsToTrades,
  guessYahooSymbol,
  pickYahooSymbol,
  t212Error,
} from '../../src/lib/t212.ts';
import type { ApiError } from '../api.ts';
import type { InstrumentJson } from '../store/t212.ts';
import { Db } from './Db.ts';
import { singleFlight } from './singleFlight.ts';
import { Yahoo } from './Yahoo.ts';

const SYNC_EVERY_MS = 15 * 60 * 1000;
/** after a failed sync, wait this long before the background tries again */
const ERROR_BACKOFF_MS = 5 * 60 * 1000;
/** at most 20 history requests a minute: one every 3.1 s keeps a long first read under the limit */
const PAGE_GAP = '3100 millis';
const ORDERS_START = '/equity/history/orders?limit=50';
const DIVIDENDS_START = '/equity/history/dividends?limit=50';

/** Trading 212 refused or didn't answer; `message` is ready for the user. */
export class T212Failure extends Schema.TaggedError<T212Failure>()('T212Failure', {
  message: Schema.String,
}) {}

/** DB trouble in the middle of a sync ends it like any other failure */
const asFailure = <A>(e: Effect.Effect<A, ApiError>) =>
  e.pipe(Effect.mapError((err) => new T212Failure({ message: `Trading 212: ${err.error}` })));

export type SyncResult = { added: number; error?: string };

/**
 * Trading 212: pulls cash, positions, orders and dividends into the database, and maps its instruments to
 * Yahoo symbols. One sync at a time; the page kicks one in the background every 15 minutes.
 */
export class T212 extends Context.Service<
  T212,
  {
    readonly status: Effect.Effect<T212Status, ApiError>;
    setMapping(ticker: string, symbol: string | null): Effect.Effect<void, ApiError>;
    /** Runs a sync, or joins the one already running (the button). */
    readonly syncOnce: Effect.Effect<SyncResult>;
    /** Starts a sync when configured, not synced for 15 min, and not right after an error. */
    readonly syncInBackground: Effect.Effect<void>;
  }
>()('warren/T212') {
  static readonly layer = Layer.effect(
    T212,
    Effect.gen(function* () {
      const db = yield* Db;
      const yahoo = yield* Yahoo;
      const store = db.t212;
      const base = yield* Config.String('T212_BASE').pipe(
        Config.withDefault('https://live.trading212.com/api/v0'),
      );
      const key = yield* Config.option(Config.Redacted('T212_API_KEY'));
      const secret = yield* Config.option(Config.Redacted('T212_API_SECRET'));
      const auth =
        Option.isSome(key) && Option.isSome(secret)
          ? Buffer.from(`${Redacted.value(key.value)}:${Redacted.value(secret.value)}`).toString('base64')
          : null;

      const state = <T>(name: string) => db.run(() => store.getState<T>(name));
      const setState = (name: string, value: unknown) => db.run(() => store.setState(name, value));

      /** GET a T212 path (relative to the API base, or a `nextPagePath` from a previous page). */
      const get = Effect.fn('T212.get')(function* (path: string) {
        const root = new URL(base);
        const url = path.startsWith(root.pathname) ? new URL(path, root.origin) : new URL(base + path);
        const res = yield* Effect.tryPromise({
          try: (signal) => fetch(url, { headers: { authorization: `Basic ${auth}` }, signal }),
          catch: () => new T212Failure({ message: 'Trading 212 neodpovídá.' }),
        }).pipe(
          Effect.timeout('10 seconds'),
          Effect.mapError((e) =>
            e instanceof T212Failure ? e : new T212Failure({ message: 'Trading 212 neodpovídá.' }),
          ),
        );
        if (!res.ok) {
          const text = yield* Effect.promise(() => res.text().catch(() => ''));
          return yield* new T212Failure({ message: t212Error(res.status, text, url.pathname) });
        }
        return yield* Effect.tryPromise({
          try: () => res.json() as Promise<unknown>,
          catch: () => new T212Failure({ message: 'Trading 212 poslal nečitelnou odpověď.' }),
        });
      });

      /**
       * A history page; when a saved cursor fails for any reason but the rate limit (expired, invalid), it's
       * forgotten so the next sync starts from the newest page instead of failing forever.
       */
      const getPage = (path: string, cursorKey: string, start: string) =>
        get(path).pipe(
          Effect.tapError((e) =>
            path !== start && !e.message.includes('omezuje')
              ? Effect.ignore(setState(cursorKey, undefined))
              : Effect.void,
          ),
        );

      /**
       * A paged history, newest first. Until it has been read once in full, a sync goes on from the page it
       * stopped at (the saved cursor), so a long history finishes over a few syncs. After that, a sync starts
       * at the newest page and stops at the first page with nothing new. Returns how many rows were new.
       */
      const syncHistory = (
        start: string,
        keys: { cursor: string; complete: string },
        savePage: (page: {
          items?: unknown[];
        }) => Effect.Effect<{ rows: number; fresh: number }, T212Failure>,
      ) =>
        Effect.gen(function* () {
          const complete = (yield* asFailure(state<boolean>(keys.complete))) === true;
          let path: string | null = complete
            ? start
            : ((yield* asFailure(state<string>(keys.cursor))) ?? start);
          let added = 0;
          let first = true;
          while (path) {
            if (!first) yield* Effect.sleep(PAGE_GAP);
            first = false;
            const page = (yield* getPage(path, keys.cursor, start)) as {
              items?: unknown[];
              nextPagePath?: string | null;
            };
            const { rows, fresh } = yield* savePage(page);
            added += fresh;
            const next = page.nextPagePath ?? null;
            if (!complete) {
              // remember where to go on if the next page fails (429)
              if (next) yield* asFailure(setState(keys.cursor, next));
              else {
                yield* asFailure(setState(keys.complete, true));
                yield* asFailure(setState(keys.cursor, undefined));
              }
            }
            path = complete && rows > 0 && fresh === 0 ? null : next;
          }
          return added;
        });

      const syncOrders = syncHistory(
        ORDERS_START,
        { cursor: 'history_cursor', complete: 'history_complete' },
        (page) => {
          const items = (page.items ?? []) as { order?: { instrument?: InstrumentJson; status?: string } }[];
          const trades = fillsToTrades(items);
          return asFailure(db.run(() => store.saveOrders(items, trades))).pipe(
            Effect.map((fresh) => ({ rows: trades.length, fresh })),
          );
        },
      );

      const syncDividends = syncHistory(
        DIVIDENDS_START,
        { cursor: 'div_cursor', complete: 'div_complete' },
        (page) => {
          const rows = dividendsToCash(page.items ?? []);
          return asFailure(db.run(() => store.saveDividends(rows))).pipe(
            Effect.map((fresh) => ({ rows: rows.length, fresh })),
          );
        },
      );

      /** Finds a Yahoo symbol for instruments without one: the ticker's guess and Yahoo's ISIN search, in the right currency. */
      const mapNewInstruments = Effect.gen(function* () {
        const todo = (yield* asFailure(db.run(() => store.listInstruments()))).filter(
          (x) => x.yahoo === null && x.auto,
        );
        for (const i of todo) {
          const guess = guessYahooSymbol(i.ticker);
          const found = i.isin ? yield* yahoo.search(i.isin) : [];
          const names = [...new Set([...(guess ? [guess] : []), ...found])].slice(0, 6);
          const candidates: { symbol: string; currency: string }[] = [];
          for (const symbol of names) {
            const currency = yield* yahoo.currency(symbol);
            if (currency) candidates.push({ symbol, currency });
          }
          // T212 quotes London in pence (GBX); Yahoo's parsed currency is GBP
          const currency = i.currency === 'GBX' || i.currency === 'GBp' ? 'GBP' : i.currency;
          const pick = pickYahooSymbol(i.ticker, currency, candidates);
          if (pick) yield* asFailure(db.run(() => store.setAutoMapping(i.ticker, pick)));
        }
      });

      /** Pulls cash, positions, orders and dividends. Keeps what it got when something fails midway. */
      const sync = Effect.gen(function* () {
        if (!auth) return { added: 0, error: 'Trading 212 není nastavený.' } satisfies SyncResult;
        let added = 0;
        const result = yield* Effect.gen(function* () {
          // cash and positions first: a rate limit on the (long) history mustn't block them
          const summary = (yield* get('/equity/account/summary')) as {
            currency?: string;
            cash?: { availableToTrade?: number };
          };
          yield* asFailure(
            setState('cash', {
              available: Number(summary.cash?.availableToTrade ?? 0),
              currency: summary.currency ?? '',
            }),
          );
          const positions = (yield* get('/equity/positions')) as {
            quantity?: number;
            instrument?: InstrumentJson;
          }[];
          yield* asFailure(db.run(() => store.savePositions(positions)));
          added += yield* syncOrders;
          added += yield* syncDividends;
          yield* mapNewInstruments;
          yield* asFailure(setState('synced_at', new Date().toISOString()));
          yield* asFailure(setState('error', undefined));
          return { added } satisfies SyncResult;
        }).pipe(
          Effect.catch((e) =>
            setState('error', { message: e.message, at: new Date().toISOString() }).pipe(
              Effect.ignore,
              Effect.as({ added, error: e.message } satisfies SyncResult),
            ),
          ),
        );
        return result;
      });

      const flight = yield* singleFlight(sync);

      const syncInBackground = Effect.gen(function* () {
        if (!auth || (yield* flight.running)) return;
        const synced = yield* state<string>('synced_at');
        const err = yield* state<{ at: string }>('error');
        if (synced && Date.now() - Date.parse(synced) < SYNC_EVERY_MS) return;
        if (err && Date.now() - Date.parse(err.at) < ERROR_BACKOFF_MS) return;
        yield* flight.kick;
      }).pipe(Effect.ignore);

      return T212.of({
        status: db.run(() => ({
          configured: auth !== null,
          syncedAt: store.getState<string>('synced_at'),
          error: store.getState<{ message: string }>('error')?.message,
          cash: store.getState<{ available: number; currency: string }>('cash'),
          instruments: store.listInstruments(),
          positions: store.getState<{ ticker: string; quantity: number }[]>('positions') ?? [],
          positionsKnown: store.getState<unknown>('positions') !== undefined,
        })),
        setMapping: (ticker, symbol) => Effect.asVoid(db.run(() => store.setMapping(ticker, symbol))),
        syncOnce: flight.join,
        syncInBackground,
      });
    }),
  );
}
