import { Context, Effect, Layer, Ref, Schema } from 'effect';
import type { SymbolProfile } from '../../shared/types.ts';
import { parseProfile } from '../../src/lib/profiles.ts';
import { parseChart } from '../../src/lib/yahoo.ts';

/** Yahoo didn't answer (network, timeout, a body that isn't JSON). */
export class YahooError extends Schema.TaggedError<YahooError>()('YahooError', { cause: Schema.Defect() }) {}

export type Chart = { kind: 'ok'; json: unknown } | { kind: 'unknown' } | { kind: 'failed' };
type Session = { cookie: string; crumb: string };

const UA = { 'user-agent': 'Mozilla/5.0' };
const TIMEOUT = '8 seconds';

const request = (url: string, init: RequestInit = {}) =>
  Effect.tryPromise({
    try: (signal) => fetch(url, { ...init, headers: { ...UA, ...init.headers }, signal }),
    catch: (cause) => new YahooError({ cause }),
  }).pipe(
    Effect.timeout(TIMEOUT),
    Effect.mapError((cause) => (cause instanceof YahooError ? cause : new YahooError({ cause }))),
  );

const body = <A>(read: () => Promise<A>) =>
  Effect.tryPromise({ try: read, catch: (cause) => new YahooError({ cause }) });

/**
 * Yahoo Finance: daily charts (prices, splits), symbol search, and holding profiles. Its quoteSummary
 * endpoint needs a session cookie and a "crumb"; both are fetched once and reused until Yahoo refuses them.
 * Nothing here fails: Yahoo being down is an answer the callers handle (`failed`, `[]`, `undefined`).
 */
export class Yahoo extends Context.Service<
  Yahoo,
  {
    chart(symbol: string, query: string): Effect.Effect<Chart>;
    /** Today's (the last session's) prices every 5 minutes, as Yahoo's JSON; null when it didn't answer. */
    intraday(symbol: string): Effect.Effect<unknown>;
    /** The currency Yahoo quotes a symbol in, or null when it doesn't know it. */
    currency(symbol: string): Effect.Effect<string | null>;
    /** Symbols Yahoo finds for a query (e.g. an ISIN). */
    search(query: string): Effect.Effect<string[]>;
    /** undefined when Yahoo couldn't be asked (try again later), null when it has no profile. */
    profile(symbol: string): Effect.Effect<SymbolProfile | null | undefined>;
  }
>()('warren/Yahoo') {
  static readonly layer = Layer.effect(
    Yahoo,
    Effect.gen(function* () {
      const session = yield* Ref.make<Session | null>(null);

      const chart = Effect.fn('Yahoo.chart')(
        function* (symbol: string, query: string) {
          const res = yield* request(
            `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&${query}`,
          );
          if (res.status === 404) return { kind: 'unknown' } as const;
          if (!res.ok) return { kind: 'failed' } as const;
          return { kind: 'ok', json: yield* body(() => res.json()) } as const;
        },
        Effect.catch(() => Effect.succeed<Chart>({ kind: 'failed' })),
      );

      const intraday = Effect.fn('Yahoo.intraday')(
        function* (symbol: string) {
          const res = yield* request(
            `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=5m&range=1d`,
          );
          if (!res.ok) return null;
          return yield* body(() => res.json() as Promise<unknown>);
        },
        Effect.catch(() => Effect.succeed(null)),
      );

      const currency = (symbol: string) =>
        Effect.map(chart(symbol, 'range=5d'), (r) =>
          r.kind === 'ok' ? (parseChart(r.json)?.currency ?? null) : null,
        );

      const search = Effect.fn('Yahoo.search')(
        function* (query: string) {
          const res = yield* request(
            `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=10&newsCount=0`,
          );
          const json = (yield* body(() => res.json())) as { quotes?: { symbol?: string }[] };
          return (json.quotes ?? []).flatMap((q) => (q.symbol ? [q.symbol] : []));
        },
        Effect.catch(() => Effect.succeed<string[]>([])),
      );

      const newSession = Effect.gen(function* () {
        const res = yield* request('https://fc.yahoo.com', { redirect: 'manual' });
        const cookie = res.headers
          .getSetCookie()
          .map((c) => c.split(';')[0])
          .join('; ');
        if (!cookie) return null;
        const crumbRes = yield* request('https://query1.finance.yahoo.com/v1/test/getcrumb', {
          headers: { cookie },
        });
        const crumb = crumbRes.ok ? (yield* body(() => crumbRes.text())).trim() : '';
        if (!crumb || crumb.includes('<')) return null;
        return { cookie, crumb };
      }).pipe(Effect.catch(() => Effect.succeed(null)));

      const getSession = Effect.gen(function* () {
        const known = yield* Ref.get(session);
        if (known) return known;
        const fresh = yield* newSession;
        yield* Ref.set(session, fresh);
        return fresh;
      });

      const profile = Effect.fn('Yahoo.profile')(
        function* (symbol: string) {
          const s = yield* getSession;
          if (!s) return undefined;
          const res = yield* request(
            `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=assetProfile,quoteType,topHoldings&crumb=${encodeURIComponent(s.crumb)}`,
            { headers: { cookie: s.cookie } },
          );
          // an expired session: start a new one next time
          if (res.status === 401 || res.status === 403) {
            yield* Ref.set(session, null);
            return undefined;
          }
          if (res.status === 404) return null;
          if (!res.ok) return undefined;
          return parseProfile(yield* body(() => res.json()));
        },
        Effect.catch(() => Effect.succeed(undefined)),
      );

      return Yahoo.of({ chart, intraday, currency, search, profile });
    }),
  );
}
