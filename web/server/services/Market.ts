import { Context, Effect, Layer } from 'effect';
import {
  MARKETS,
  type MarketQuote,
  parseIntraday,
  parsePseIndex,
  periodReturns,
} from '../../src/lib/market.ts';
import { parseChart } from '../../src/lib/yahoo.ts';
import { Yahoo } from './Yahoo.ts';

/** how long one read of the markets is served before Yahoo is asked again */
const FRESH_MS = 60_000;
/** the daily closes behind the 3 m / 6 m / YTD / 1 y returns change once a day: asked for once an hour */
const HISTORY_MS = 3_600_000;
const today = () => new Date().toISOString().slice(0, 10);

/**
 * The market strip: today's move of a few indexes, Bitcoin and gold, from Yahoo. Kept in memory for a
 * minute, so pages polling every minute ask Yahoo at most once a minute; a market Yahoo doesn't answer
 * for is left out.
 */
export class Market extends Context.Service<Market, { readonly quotes: Effect.Effect<MarketQuote[]> }>()(
  'warren/Market',
) {
  static readonly layer = Layer.effect(
    Market,
    Effect.gen(function* () {
      const yahoo = yield* Yahoo;
      const quote = (symbol: string, name: string) =>
        Effect.map(yahoo.intraday(symbol), (json) => parseIntraday(json, symbol, name));
      // two years of daily closes per index, for its returns; a failed read is asked for again next time
      const history = new Map<string, { at: number; closes: [string, number][] }>();
      /** the Prague exchange's daily closes of one of its indexes (Yahoo keeps none for PX) */
      const pseCloses = (index: string) =>
        Effect.tryPromise({
          try: (signal) =>
            fetch(`https://www.pse.cz/api/index-chart?indexName=${encodeURIComponent(index)}`, {
              headers: { 'user-agent': 'Mozilla/5.0', 'x-requested-with': 'XMLHttpRequest' },
              signal,
            }).then((r) => (r.ok ? r.json() : null)),
          catch: () => null,
        }).pipe(
          Effect.timeout('10 seconds'),
          Effect.map(parsePseIndex),
          Effect.catch(() => Effect.succeed<[string, number][]>([])),
        );
      const yahooCloses = (symbol: string) =>
        Effect.map(yahoo.chart(symbol, 'range=2y'), (r) =>
          r.kind === 'ok' ? (parseChart(r.json)?.closes ?? []) : [],
        );
      const closesOf = (m: (typeof MARKETS)[number]) =>
        Effect.suspend(() => {
          const known = history.get(m.symbol);
          if (known && Date.now() - known.at < HISTORY_MS) return Effect.succeed(known.closes);
          return Effect.map(m.pse ? pseCloses(m.pse) : yahooCloses(m.symbol), (closes) => {
            if (closes.length) history.set(m.symbol, { at: Date.now(), closes });
            return closes;
          });
        });
      // a closed market with a future shows the future instead (the index's last close is old news)
      const load = Effect.forEach(
        MARKETS,
        (m): Effect.Effect<MarketQuote | null> =>
          Effect.gen(function* () {
            const [spot, closes] = yield* Effect.all([quote(m.symbol, m.name), closesOf(m)], {
              concurrency: 2,
            });
            if (!spot) return null;
            // the returns are always the index's, also while its future is shown
            const returns = periodReturns(closes, spot.price, today());
            if (m.future && spot.open === false) {
              const fut = yield* quote(m.future.symbol, m.future.name);
              if (fut) return { ...fut, short: m.short, future: true, returns } satisfies MarketQuote;
            }
            return { ...spot, short: m.short, returns } satisfies MarketQuote;
          }),
        { concurrency: 'unbounded' },
      ).pipe(Effect.map((qs) => qs.filter((q): q is MarketQuote => q !== null)));
      // the last read and when it was made; a read that got nothing isn't kept
      let cached: { at: number; quotes: MarketQuote[] } | undefined;
      const quotes = Effect.suspend(() =>
        cached && Date.now() - cached.at < FRESH_MS
          ? Effect.succeed(cached.quotes)
          : Effect.tap(load, (qs) =>
              Effect.sync(() => {
                if (qs.length) cached = { at: Date.now(), quotes: qs };
              }),
            ),
      );
      return Market.of({ quotes });
    }),
  );
}
