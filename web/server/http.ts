import { Effect, Layer } from 'effect';
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http';
import { HttpApiBuilder, HttpApiError } from 'effect/http-api';
import { parseManualCash } from '../src/lib/manualCash.ts';
import { foreignOrigin } from '../src/lib/yahoo.ts';
import { Api, ApiError } from './api.ts';
import { Db, toApiError } from './services/Db.ts';
import { Finance } from './services/Finance.ts';
import { Market } from './services/Market.ts';
import { Portfolio } from './services/Portfolio.ts';
import { Profiles } from './services/Profiles.ts';
import { T212 } from './services/T212.ts';
import { makeAnalysesStore } from './store/analyses.ts';
import { makeStrategyStore } from './store/strategy.ts';

const strategy = makeStrategyStore();
const analyses = makeAnalysesStore();

const ok = { ok: true } as const;
/** A read model as plain JSON, as JSON.stringify writes it (undefined fields left out, NaN as null). */
const json = (data: unknown) => HttpServerResponse.jsonUnsafe(data);

const FinanceHandlers = HttpApiBuilder.group(
  Api,
  'finance',
  Effect.fn(function* (handlers) {
    const finance = yield* Finance;
    return handlers.handleAll({
      state: ({ query }) => Effect.map(finance.state(query.year), json),
      createTransaction: ({ payload }) => Effect.map(finance.createTransaction(payload), (id) => ({ id })),
      updateTransaction: ({ params, payload }) =>
        Effect.as(finance.updateTransaction(params.id, payload), ok),
      deleteTransaction: ({ params }) => Effect.as(finance.deleteTransaction(params.id), ok),
      saveCategory: ({ params, payload }) =>
        Effect.as(finance.saveCategory(params.year, params.id, payload), ok),
      deleteCategory: ({ params }) => Effect.as(finance.deleteCategory(params.year, params.id), ok),
      savePlan: ({ params, payload }) =>
        Effect.as(finance.savePlan(params.year, params.categoryId, payload), ok),
      copyPlans: ({ params }) => Effect.as(finance.copyPlans(params.from, params.year), ok),
      createSnapshot: ({ payload }) => Effect.map(finance.createSnapshot(payload), (id) => ({ id })),
      updateSnapshot: ({ params, payload }) => Effect.as(finance.updateSnapshot(params.id, payload), ok),
      deleteSnapshot: ({ params }) => Effect.as(finance.deleteSnapshot(params.id), ok),
      saveSettings: ({ query, payload }) => Effect.as(finance.saveSettings(query.year, payload), ok),
    });
  }),
);

const MortgageHandlers = HttpApiBuilder.group(
  Api,
  'mortgage',
  Effect.fn(function* (handlers) {
    const finance = yield* Finance;
    return handlers.handleAll({
      get: () => Effect.map(finance.mortgage, (mortgage) => json({ mortgage })),
      payments: () => Effect.map(finance.mortgagePayments, (payments) => json({ payments })),
      save: ({ payload }) => Effect.as(finance.saveMortgage(payload), ok),
      remove: () => Effect.as(finance.saveMortgage(null), ok),
    });
  }),
);

const PortfolioHandlers = HttpApiBuilder.group(
  Api,
  'portfolio',
  Effect.fn(function* (handlers) {
    const portfolio = yield* Portfolio;
    const t212 = yield* T212;
    const profiles = yield* Profiles;
    const db = yield* Db;
    return handlers.handleAll({
      get: () =>
        Effect.gen(function* () {
          const data = yield* portfolio.data;
          // old prices, a T212 sync due, profiles missing: started in the background, the page gets the cache now
          if (data.stale) yield* portfolio.refreshInBackground;
          yield* t212.syncInBackground;
          // sector / region of each holding: asked once, kept for a month
          yield* profiles.inBackground([
            ...data.trades.map((t) => t.symbol),
            ...(data.watchlist ?? []).filter((w) => w.doneAt === null).map((w) => w.symbol),
          ]);
          return json({ ...data, t212: yield* t212.status, profiles: yield* profiles.list });
        }),
      import: ({ query, payload }) =>
        payload.length > 1_000_000
          ? Effect.fail(new ApiError({ error: 'Soubor je příliš velký.' }))
          : Effect.map(portfolio.importCsv(payload, { force: query.force === '1' }), json),
      addCash: ({ payload }) =>
        Effect.try({ try: () => parseManualCash(payload), catch: toApiError }).pipe(
          Effect.flatMap(portfolio.addManualCash),
          Effect.map((id) => ({ id })),
        ),
      deleteCash: ({ params }) => Effect.as(portfolio.deleteManualCash(params.id), ok),
      syncT212: () => Effect.map(t212.syncOnce, json),
      mapT212: ({ payload }) => {
        const symbol = payload.symbol?.trim() ? payload.symbol.trim().toUpperCase() : null;
        return Effect.as(t212.setMapping(payload.ticker, symbol), ok);
      },
      refresh: () => Effect.map(portfolio.refreshAll({ force: true }), json),
      addWatch: ({ payload }) => Effect.map(portfolio.addWatch(payload.input), (id) => ({ id })),
      updateWatch: ({ params, payload }) => Effect.as(db.run(() => db.watchlist.update(params.id, payload)), ok),
      watchDone: ({ params }) => Effect.as(portfolio.markWatchDone(params.id), ok),
      watchReopen: ({ params }) => Effect.as(db.run(() => db.watchlist.reopen(params.id)), ok),
      reorderWatch: ({ payload }) => Effect.as(db.run(() => db.watchlist.reorder([...payload.ids])), ok),
      saveWatchNotes: ({ payload }) => Effect.as(db.run(() => db.watchlist.saveNotes(payload.text)), ok),
      deleteWatch: ({ params }) => Effect.as(db.run(() => db.watchlist.remove(params.id)), ok),
      // the investing rules are a markdown file in the /stock-analysis skill; the general ones a table
      strategy: () =>
        Effect.map(
          db.run(() => ({ investing: strategy.list(), general: db.strategyGeneral.list(), path: strategy.path })),
          json,
        ),
      analyses: () => Effect.map(db.run(() => ({ analyses: analyses.list() })), json),
      analysis: ({ params, query }) => Effect.map(db.run(() => analyses.get(params.symbol, query.date)), json),
      saveStrategy: ({ payload }) =>
        Effect.as(
          db.run(() =>
            payload.category === 'investing'
              ? strategy.save([...payload.items])
              : db.strategyGeneral.save([...payload.items]),
          ),
          ok,
        ),
    });
  }),
);

const MarketHandlers = HttpApiBuilder.group(
  Api,
  'market',
  Effect.fn(function* (handlers) {
    const market = yield* Market;
    return handlers.handleAll({ quotes: () => Effect.map(market.quotes, (quotes) => json({ quotes })) });
  }),
);

const json400 = (error: string) => HttpServerResponse.jsonUnsafe({ error }, { status: 400 });

/**
 * Only the app itself may change data: a page on another site can't post to this local API. And a request
 * the schemas turn away gets `{ error }` with the schema's message, like every other failure the page shows.
 */
const Guard = HttpRouter.middleware(
  (app) =>
    Effect.gen(function* () {
      const req = yield* HttpServerRequest.HttpServerRequest;
      if (req.method !== 'GET' && req.method !== 'HEAD' && foreignOrigin(req.headers.origin))
        return HttpServerResponse.jsonUnsafe({ error: 'Požadavek z jiné stránky.' }, { status: 403 });
      return yield* app;
    }).pipe(
      Effect.catchDefect((defect) =>
        // only a bad request; a response that fails to encode stays a 500
        HttpApiError.HttpApiSchemaError.is(defect) &&
        ['Params', 'Query', 'Headers', 'Payload'].includes(defect.kind)
          ? Effect.succeed(json400(defect.cause.message.split('\n')[0] ?? 'Neplatná data.'))
          : Effect.die(defect),
      ),
    ),
  { global: true },
);

/** The API's routes, each group with the services it uses. */
export const ApiRoutes = HttpApiBuilder.layer(Api).pipe(
  Layer.provide([FinanceHandlers, MortgageHandlers, PortfolioHandlers, MarketHandlers]),
  Layer.provideMerge(Guard),
);
