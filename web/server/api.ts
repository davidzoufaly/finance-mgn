import { Schema } from 'effect';
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api';

/**
 * The app's HTTP API, schema first: every request body, path and query is decoded by these schemas before a
 * handler runs (a bad one gets a 400 with the schema's message). Big read models (`/state`, `/portfolio`)
 * are typed by `shared/types.ts` and sent as they are.
 */

/** Every failure the app shows to the user: `{ error }` with a Czech message, status 400. */
export class ApiError extends Schema.TaggedError<ApiError>()(
  'ApiError',
  { error: Schema.String },
  { httpApiStatus: 400 },
) {}

// ---------- building blocks ----------
const fail = (message: string) => ({ message });
/** A finite number; anything else (a string, NaN) fails with `message`. */
const finite = (message: string) =>
  Schema.Number.annotate(fail(message)).check(Schema.isFinite(fail(message)));

const isoDate = (message = 'Neplatné datum.') =>
  Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, fail(message)));

/** A real calendar day: the pattern alone lets 2026-02-30 through. */
const realDate = (message = 'Neplatné datum.') =>
  isoDate(message).check(
    Schema.makeFilter((s: string) => {
      const [y, m, d] = s.split('-').map(Number) as [number, number, number];
      return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === s || message;
    }),
  );

const between = (what: string, min: number, max = Number.POSITIVE_INFINITY) =>
  finite(`${what} musí být číslo od ${min} do ${max}.`).check(
    Schema.makeFilter((n: number) => (n >= min && n <= max) || `${what} musí být číslo od ${min} do ${max}.`),
  );

const nonZero = finite('Částka musí být nenulové číslo.').check(
  Schema.makeFilter((n: number) => n !== 0 || 'Částka musí být nenulové číslo.'),
);

const Ok = Schema.Struct({ ok: Schema.Literal(true) });
const Created = Schema.Struct({ id: Schema.Number }).pipe(HttpApiSchema.status(201));
/** A read model whose type lives in shared/types.ts. */
const Json = Schema.Unknown;
/** A body checked by a shared parser (src/lib) instead of a schema. */
const AnyObject = Schema.Record(Schema.String, Schema.Unknown);

// ---------- request bodies ----------
export const TransactionBody = Schema.Struct({
  kind: Schema.Literals(['expense', 'income', 'investment']).annotate(fail('Neplatný typ.')),
  amount: nonZero,
  date: isoDate(),
  categoryId: Schema.optional(Schema.NullOr(Schema.String)),
  bank: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  note: Schema.optional(Schema.String),
});

export const CategoryBody = Schema.Struct({
  kind: Schema.Literals(['expense', 'income']),
  parentId: Schema.NullOr(Schema.String),
  name: Schema.String.check(Schema.makeFilter((s: string) => s.trim() !== '' || 'Chybí název.')),
  sort: Schema.Finite,
});

const planNumber = Schema.optionalKey(finite('Plán musí být číslo.'));
export const PlanBody = Schema.Struct({
  realistic: planNumber,
  negative: planNumber,
  positive: planNumber,
});

export const SnapshotBody = Schema.Struct({
  date: isoDate(),
  label: Schema.optional(Schema.String),
  items: Schema.optional(
    Schema.Array(
      Schema.Struct({
        section: Schema.Literals(['asset', 'property']),
        name: Schema.optional(Schema.String),
        type: Schema.optional(Schema.String),
        value: Schema.optional(Schema.Unknown),
      }),
    ),
  ),
});

/** 50 years; more is a typo, and the schedule would run for ages. */
const MAX_TERM_MONTHS = 600;
export const MortgageBody = Schema.Struct({
  principal: between('Výše úvěru', 1),
  contractDate: Schema.optional(realDate('Neplatné datum smlouvy.')),
  paymentCategory: Schema.optional(
    Schema.Struct({ parent: Schema.optional(Schema.String), name: Schema.optional(Schema.String) }),
  ),
  firstPayment: realDate('Neplatné datum první splátky.'),
  termMonths: between('Doba splácení (měsíce)', 1, MAX_TERM_MONTHS),
  rates: Schema.Array(
    Schema.Struct({ from: realDate('Neplatné datum sazby.'), rate: between('Sazba', 0, 1) }),
  ).check(Schema.makeFilter((r: readonly unknown[]) => r.length > 0 || 'Chybí úroková sazba.')),
  extras: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.optional(Schema.String),
        date: realDate('Neplatné datum mimořádné splátky.'),
        amount: between('Částka', 0),
        note: Schema.optional(Schema.String),
      }),
    ),
  ),
  afterExtra: Schema.optional(Schema.Literals(['payment', 'term'])),
});

export const MappingBody = Schema.Struct({
  ticker: Schema.String.check(Schema.makeFilter((s: string) => s !== '' || 'Chybí ticker.')),
  symbol: Schema.optional(Schema.NullOr(Schema.String)),
});

const watchAction = Schema.Literals(['sell', 'reduce', 'accumulate', 'buy']).annotate(fail('Neplatná akce.'));

export const WatchAddBody = Schema.Struct({ input: Schema.String });

export const WatchPatchBody = Schema.Struct({
  action: Schema.optional(watchAction),
  note: Schema.optional(
    Schema.String.check(Schema.makeFilter((s: string) => s.length <= 2000 || 'Poznámka je moc dlouhá.')),
  ),
  active: Schema.optional(Schema.Boolean),
  targetPrice: Schema.optional(
    Schema.NullOr(
      Schema.Number.check(Schema.makeFilter((n: number) => (Number.isFinite(n) && n > 0) || 'Cena musí být kladné číslo.')),
    ),
  ),
});

export const WatchOrderBody = Schema.Struct({ ids: Schema.Array(Schema.Int) });

export const WatchNotesBody = Schema.Struct({
  text: Schema.String.check(
    Schema.makeFilter((s: string) => s.length <= 20_000 || 'Poznámka je moc dlouhá.'),
  ),
});

export const StrategyBody = Schema.Struct({
  /** investing: the skill's STRATEGY.md; general: the database */
  category: Schema.Literals(['investing', 'general']).annotate(fail('Neplatná kategorie.')),
  items: Schema.Array(
    Schema.String.check(Schema.makeFilter((s: string) => s.length <= 1000 || 'Pravidlo je moc dlouhé.')),
  ).check(Schema.makeFilter((a: readonly string[]) => a.length <= 500 || 'Pravidel je moc.')),
});

// ---------- endpoints ----------
const yearQuery = { year: Schema.optional(Schema.Int) };

export class FinanceGroup extends HttpApiGroup.make('finance').add(
  HttpApiEndpoint.get('state', '/state', { query: yearQuery, success: Json, error: ApiError }),

  HttpApiEndpoint.post('createTransaction', '/transactions', {
    payload: TransactionBody,
    success: Created,
    error: ApiError,
  }),
  HttpApiEndpoint.put('updateTransaction', '/transactions/:id', {
    params: { id: Schema.Int },
    payload: TransactionBody,
    success: Ok,
    error: ApiError,
  }),
  HttpApiEndpoint.delete('deleteTransaction', '/transactions/:id', {
    params: { id: Schema.Int },
    success: Ok,
    error: ApiError,
  }),

  HttpApiEndpoint.put('saveCategory', '/categories/:year/:id', {
    params: { year: Schema.Int, id: Schema.String },
    payload: CategoryBody,
    success: Ok,
    error: ApiError,
  }),
  HttpApiEndpoint.delete('deleteCategory', '/categories/:year/:id', {
    params: { year: Schema.Int, id: Schema.String },
    success: Ok,
    error: ApiError,
  }),

  HttpApiEndpoint.put('savePlan', '/plans/:year/:categoryId', {
    params: { year: Schema.Int, categoryId: Schema.String },
    payload: PlanBody,
    success: Ok,
    error: ApiError,
  }),
  HttpApiEndpoint.post('copyPlans', '/plans/:year/copy-from/:from', {
    params: { year: Schema.Int, from: Schema.Int },
    success: Ok,
    error: ApiError,
  }),

  HttpApiEndpoint.post('createSnapshot', '/snapshots', {
    payload: SnapshotBody,
    success: Created,
    error: ApiError,
  }),
  HttpApiEndpoint.put('updateSnapshot', '/snapshots/:id', {
    params: { id: Schema.Int },
    payload: SnapshotBody,
    success: Ok,
    error: ApiError,
  }),
  HttpApiEndpoint.delete('deleteSnapshot', '/snapshots/:id', {
    params: { id: Schema.Int },
    success: Ok,
    error: ApiError,
  }),

  // the settings object is large and grows; the handler reads the per-year fields it knows
  HttpApiEndpoint.put('saveSettings', '/settings', {
    query: yearQuery,
    payload: AnyObject,
    success: Ok,
    error: ApiError,
  }),
) {}

export class MortgageGroup extends HttpApiGroup.make('mortgage')
  .add(
    HttpApiEndpoint.get('get', '/', { success: Json, error: ApiError }),
    HttpApiEndpoint.get('payments', '/payments', { success: Json, error: ApiError }),
    HttpApiEndpoint.put('save', '/', { payload: MortgageBody, success: Ok, error: ApiError }),
    HttpApiEndpoint.delete('remove', '/', { success: Ok, error: ApiError }),
  )
  .prefix('/mortgage') {}

export class PortfolioGroup extends HttpApiGroup.make('portfolio')
  .add(
    HttpApiEndpoint.get('get', '/', { success: Json, error: ApiError }),
    HttpApiEndpoint.post('import', '/import', {
      query: { force: Schema.optional(Schema.String) },
      payload: Schema.String.pipe(HttpApiSchema.asText({ contentType: 'text/csv' })),
      success: Json,
      error: ApiError,
    }),
    // checked by parseManualCash (src/lib/manualCash.ts), shared with its tests
    HttpApiEndpoint.post('addCash', '/cash', { payload: AnyObject, success: Created, error: ApiError }),
    HttpApiEndpoint.delete('deleteCash', '/cash/:id', {
      params: { id: Schema.Int },
      success: Ok,
      error: ApiError,
    }),
    HttpApiEndpoint.post('syncT212', '/t212/sync', { success: Json, error: ApiError }),
    HttpApiEndpoint.put('mapT212', '/t212/mapping', { payload: MappingBody, success: Ok, error: ApiError }),
    HttpApiEndpoint.post('refresh', '/refresh', { success: Json, error: ApiError }),
    HttpApiEndpoint.put('saveWatchNotes', '/watchlist-notes', {
      payload: WatchNotesBody,
      success: Ok,
      error: ApiError,
    }),
    HttpApiEndpoint.put('reorderWatch', '/watchlist-order', {
      payload: WatchOrderBody,
      success: Ok,
      error: ApiError,
    }),
    HttpApiEndpoint.get('strategy', '/strategy', { success: Json, error: ApiError }),
    // the /stock-analysis skill's reports (JSON files it writes), read-only
    HttpApiEndpoint.get('analyses', '/analyses', { success: Json, error: ApiError }),
    HttpApiEndpoint.get('analysis', '/analyses/:symbol', {
      params: { symbol: Schema.String },
      query: { date: Schema.optional(isoDate()) },
      success: Json,
      error: ApiError,
    }),
    HttpApiEndpoint.put('saveStrategy', '/strategy', { payload: StrategyBody, success: Ok, error: ApiError }),
    HttpApiEndpoint.post('addWatch', '/watchlist', { payload: WatchAddBody, success: Created, error: ApiError }),
    HttpApiEndpoint.put('updateWatch', '/watchlist/:id', {
      params: { id: Schema.Int },
      payload: WatchPatchBody,
      success: Ok,
      error: ApiError,
    }),
    HttpApiEndpoint.post('watchDone', '/watchlist/:id/done', {
      params: { id: Schema.Int },
      success: Ok,
      error: ApiError,
    }),
    HttpApiEndpoint.post('watchReopen', '/watchlist/:id/reopen', {
      params: { id: Schema.Int },
      success: Ok,
      error: ApiError,
    }),
    HttpApiEndpoint.delete('deleteWatch', '/watchlist/:id', {
      params: { id: Schema.Int },
      success: Ok,
      error: ApiError,
    }),
  )
  .prefix('/portfolio') {}

/** Today's move of a few markets (indexes, Bitcoin, gold) for the Portfolio page's strip. */
export class MarketGroup extends HttpApiGroup.make('market').add(
  HttpApiEndpoint.get('quotes', '/market', { success: Json, error: ApiError }),
) {}

export class Api extends HttpApi.make('warren')
  .add(FinanceGroup)
  .add(MortgageGroup)
  .add(PortfolioGroup)
  .add(MarketGroup)
  .prefix('/api') {}
