import type { CashEvent, FioBalances, ImportSummary, PortfolioData, Quote, Trade } from '../shared/types.ts';
import { fxSymbol, needsFetch, parseChart, splitShifted } from '../src/lib/yahoo.ts';
import { isFioCashCsv, parseFioBalances, parseFioCash, parseFioCsv } from '../src/lib/fioCsv.ts';
import { adjustForSplits } from '../src/lib/splits.ts';
import { applyMapping } from '../src/lib/t212.ts';
import { fioImportGuard } from '../src/lib/portfolio.ts';
import { notFioReason } from '../src/lib/portfolioImport.ts';
import { db, tx } from './db.ts';

type Row = Record<string, unknown>;

/** "Same money, same days" benchmarks: MSCI World and S&P 500, accumulating ETFs in EUR. */
export const BENCHMARKS = ['EUNL.DE', 'SXR8.DE'] as const;
const TIMEOUT_MS = 8000;
const PARALLEL = 4;

// ---------- trades ----------
const toTrade = (r: Row): Trade => ({
  id: Number(r.id),
  source: r.source as Trade['source'],
  broker: r.broker as Trade['broker'],
  symbol: String(r.symbol),
  date: String(r.date),
  side: r.side as Trade['side'],
  quantity: Number(r.quantity),
  price: Number(r.price),
  currency: String(r.currency),
  fee: Number(r.fee),
  feeCurrency: String(r.fee_currency),
  feeEstimated: Number(r.fee_estimated) === 1,
  ...(typeof r.time === 'string' && r.time ? { time: r.time } : {}),
  ...(typeof r.fx_czk === 'number' && r.fx_czk > 0 ? { fxCzk: r.fx_czk } : {}),
});

const t212Symbol = () =>
  new Map(
    (db.prepare('SELECT ticker, yahoo FROM t212_instruments WHERE yahoo IS NOT NULL').all() as Row[]).map(
      (r) => [String(r.ticker), String(r.yahoo)],
    ),
  );

const listCash = (): CashEvent[] =>
  (db.prepare('SELECT * FROM cash_events ORDER BY date, id').all() as Row[]).map((r) => ({
    id: Number(r.id),
    source: r.source as CashEvent['source'],
    broker: r.broker as CashEvent['broker'],
    symbol: String(r.symbol),
    date: String(r.date),
    kind: r.kind as CashEvent['kind'],
    amount: Number(r.amount),
    currency: String(r.currency),
    ...(r.note ? { note: String(r.note) } : {}),
  }));

/** Replaces every Fio dividend / tax / fee row (the Fio export is their source). */
const replaceFioCash = (rows: Omit<CashEvent, 'id'>[]) =>
  tx(() => {
    // only rows from a Fio file; typed-in ones (source 'manual') stay
    db.prepare("DELETE FROM cash_events WHERE broker = 'fio' AND source = 'fio-csv'").run();
    const ins = db.prepare(
      'INSERT INTO cash_events (source, broker, symbol, date, kind, amount, currency) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const c of rows) ins.run(c.source, c.broker, c.symbol, c.date, c.kind, c.amount, c.currency);
  });

export const listTrades = (): Trade[] =>
  (db.prepare('SELECT * FROM trades ORDER BY date, id').all() as Row[]).map(toTrade);

/** All trades, T212 ones under their Yahoo symbol (mapping edits apply at once); `unmapped` T212 tickers have none. */
const mappedTrades = () =>
  applyMapping(
    listTrades(),
    (db.prepare('SELECT ticker, yahoo FROM t212_instruments').all() as Row[]).map((r) => ({
      ticker: String(r.ticker),
      yahoo: r.yahoo === null ? null : String(r.yahoo),
    })),
  );

/** A Fio export is the source of truth for Fio trades: an import replaces them all, in one transaction. */
export const replaceCsvTrades = (rows: Omit<Trade, 'id'>[]) =>
  tx(() => {
    db.prepare("DELETE FROM trades WHERE broker = 'fio'").run();
    const ins = db.prepare(
      `INSERT INTO trades (source, broker, symbol, date, side, quantity, price, currency, fee, fee_currency, fee_estimated, fx_czk, time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const t of rows)
      ins.run(
        t.source,
        t.broker,
        t.symbol,
        t.date,
        t.side,
        t.quantity,
        t.price,
        t.currency,
        t.fee,
        t.feeCurrency,
        t.feeEstimated ? 1 : 0,
        t.fxCzk ?? null,
        t.time ?? null,
      );
  });

// ---------- price cache ----------
const quoteRows = () => db.prepare('SELECT * FROM quotes').all() as Row[];

const lastClose = (symbol: string) =>
  (
    db
      .prepare('SELECT date, close FROM price_history WHERE symbol = ? ORDER BY date DESC LIMIT 1')
      .get(symbol) as Row | undefined
  )?.date as string | undefined;

/** Per symbol: when its quote was fetched and its last failed/unknown attempt, for `needsFetch`. */
const fetchState = () => {
  const m = new Map<string, { fetchedAt?: string; attemptAt?: string; attempt?: 'failed' | 'unknown' }>();
  for (const q of quoteRows()) m.set(String(q.symbol), { fetchedAt: String(q.fetched_at) });
  for (const a of db.prepare('SELECT * FROM price_attempts').all() as Row[])
    m.set(String(a.symbol), {
      ...m.get(String(a.symbol)),
      attemptAt: String(a.attempted_at),
      attempt: a.result as 'failed' | 'unknown',
    });
  return m;
};

const recordAttempt = (symbol: string, result: 'ok' | 'failed' | 'unknown') =>
  result === 'ok'
    ? db.prepare('DELETE FROM price_attempts WHERE symbol = ?').run(symbol)
    : db
        .prepare(
          'INSERT INTO price_attempts (symbol, attempted_at, result) VALUES (?, ?, ?) ON CONFLICT(symbol) DO UPDATE SET attempted_at = excluded.attempted_at, result = excluded.result',
        )
        .run(symbol, new Date().toISOString(), result);

type Fetched = { kind: 'ok'; json: unknown } | { kind: 'unknown' } | { kind: 'failed' };

const fetchChart = async (symbol: string, query: string): Promise<Fetched> => {
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&${query}`,
      { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    if (res.status === 404) return { kind: 'unknown' };
    if (!res.ok) return { kind: 'failed' };
    return { kind: 'ok', json: await res.json() };
  } catch {
    return { kind: 'failed' };
  }
};

/** Writes one symbol's quote and closes; `replace` swaps its whole history (after a split). */
const store = (symbol: string, d: NonNullable<ReturnType<typeof parseChart>>, replace: boolean) =>
  tx(() => {
    if (replace) db.prepare('DELETE FROM price_history WHERE symbol = ?').run(symbol);
    const up = db.prepare(
      'INSERT INTO price_history (symbol, date, close) VALUES (?, ?, ?) ON CONFLICT(symbol, date) DO UPDATE SET close = excluded.close',
    );
    for (const [date, close] of d.closes) up.run(symbol, date, close);
    // splits: a full fetch knows them all, an incremental one only the recent ones
    if (replace) db.prepare('DELETE FROM price_splits WHERE symbol = ?').run(symbol);
    const sp = db.prepare(
      'INSERT INTO price_splits (symbol, date, ratio) VALUES (?, ?, ?) ON CONFLICT(symbol, date) DO UPDATE SET ratio = excluded.ratio',
    );
    for (const [date, ratio] of d.splits) sp.run(symbol, date, ratio);
    if (replace) db.prepare('INSERT OR IGNORE INTO price_splits_checked (symbol) VALUES (?)').run(symbol);
    db.prepare(
      `INSERT INTO quotes (symbol, price, previous_close, currency, price_divisor, fetched_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(symbol) DO UPDATE SET price = excluded.price, previous_close = excluded.previous_close,
       currency = excluded.currency, price_divisor = excluded.price_divisor, fetched_at = excluded.fetched_at`,
    ).run(
      symbol,
      d.price,
      Number.isFinite(d.previousClose) ? d.previousClose : null,
      d.currency,
      d.priceDivisor,
      new Date().toISOString(),
    );
  });

/** Stored closes differ from Yahoo's by more than 1 % on a shared day: Yahoo re-adjusted (a split). */
const historyMoved = (symbol: string, closes: [string, number][]) => {
  const last = lastClose(symbol);
  if (!last) return false;
  const stored = new Map(
    (
      db
        .prepare('SELECT date, close FROM price_history WHERE symbol = ? AND date >= ?')
        .all(symbol, closes[0]?.[0] ?? last) as Row[]
    ).map((r) => [String(r.date), Number(r.close)] as const),
  );
  return splitShifted(stored, last, closes);
};

/** `range=max` quietly returns monthly bars; an explicit window from 1970 keeps them daily. */
const FULL = () => `period1=0&period2=${Math.floor(Date.now() / 1000)}&events=split`;

const splitsChecked = (symbol: string) =>
  !!db.prepare('SELECT 1 FROM price_splits_checked WHERE symbol = ?').get(symbol);

const refreshOne = async (symbol: string): Promise<'ok' | 'unknown' | 'failed'> => {
  // a symbol whose splits were never read gets one full fetch (history from before splits were stored)
  const last = splitsChecked(symbol) ? lastClose(symbol) : undefined;
  const from = last ? Math.floor((Date.parse(`${last}T00:00:00Z`) - 7 * 86_400_000) / 1000) : 0;
  const r = await fetchChart(
    symbol,
    last ? `period1=${from}&period2=${Math.floor(Date.now() / 1000)}&events=split` : FULL(),
  );
  if (r.kind !== 'ok') return r.kind;
  const d = parseChart(r.json);
  if (!d) return 'unknown';
  if (last && historyMoved(symbol, d.closes)) {
    const all = await fetchChart(symbol, FULL());
    const full = all.kind === 'ok' ? parseChart(all.json) : null;
    if (!full) return 'failed';
    store(symbol, full, true);
    return 'ok';
  }
  store(symbol, d, !last);
  return 'ok';
};

/** Stock splits per symbol, oldest first. */
const allSplits = () => {
  const out: Record<string, [string, number][]> = {};
  for (const r of db
    .prepare('SELECT symbol, date, ratio FROM price_splits ORDER BY symbol, date')
    .all() as Row[])
    (out[String(r.symbol)] ??= []).push([String(r.date), Number(r.ratio)]);
  return out;
};

/** Fetches stale symbols (or all with `force`) from Yahoo; a failed fetch keeps the cache. */
export async function refresh(
  symbols: string[],
  { force = false } = {},
): Promise<{ unknown: string[]; failed: string[] }> {
  const state = fetchState();
  const now = Date.now();
  const todo = [...new Set(symbols)].filter((s) => force || needsFetch(state.get(s) ?? {}, now));
  const unknown: string[] = [];
  const failed: string[] = [];
  for (let i = 0; i < todo.length; i += PARALLEL) {
    const batch = todo.slice(i, i + PARALLEL);
    const res = await Promise.all(batch.map(refreshOne));
    res.forEach((r, j) => {
      recordAttempt(batch[j]!, r);
      if (r === 'unknown') unknown.push(batch[j]!);
      if (r === 'failed') failed.push(batch[j]!);
    });
  }
  return { unknown, failed };
}

/** Every symbol the page needs: traded ones, the benchmarks and the Kč rates of all trade currencies. */
const neededSymbols = () => {
  const { trades: all, unmapped } = mappedTrades();
  // unmapped T212 tickers mean nothing to Yahoo
  const trades = all.filter((t) => !unmapped.includes(t.symbol));
  const currencies = new Set([...trades.map((t) => t.currency), ...trades.map((t) => t.feeCurrency), 'EUR']);
  const fx = [...currencies].map((c) => (c ? fxSymbol(c) : null)).filter((s): s is string => s !== null);
  return [...new Set([...trades.map((t) => t.symbol), ...BENCHMARKS, ...fx])];
};

export const refreshAll = (opts?: { force?: boolean }) => refresh(neededSymbols(), opts);

let running: Promise<unknown> | null = null;
/** Starts a background refresh unless one is already running. */
export const refreshInBackground = () => {
  running ??= refreshAll().finally(() => {
    running = null;
  });
};

/** The currency Yahoo quotes a symbol in, or null when it doesn't know it (used to pick T212 mappings). */
export async function yahooCurrency(symbol: string): Promise<string | null> {
  const r = await fetchChart(symbol, 'range=5d');
  return r.kind === 'ok' ? (parseChart(r.json)?.currency ?? null) : null;
}

// ---------- reads ----------
/** Everything the page needs, from the cache only (fast, works offline). */
export function portfolioData(): PortfolioData {
  const quotes: Record<string, Quote> = {};
  for (const q of quoteRows())
    quotes[String(q.symbol)] = {
      symbol: String(q.symbol),
      price: Number(q.price),
      previousClose: q.previous_close === null ? Number.NaN : Number(q.previous_close),
      currency: String(q.currency),
      fetchedAt: String(q.fetched_at),
    };
  // raw trades (Fio export, T212) in today's shares
  const trades = adjustForSplits(mappedTrades().trades, allSplits());
  // history only from just before the first trade: the page never looks earlier (10 MB → a fraction)
  const first = trades.reduce((m, t) => (t.date < m ? t.date : m), '9999-12-31');
  const from = new Date(
    Date.parse(`${first === '9999-12-31' ? '1970-01-01' : first}T00:00:00Z`) - 10 * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  const history: Record<string, [string, number][]> = {};
  for (const r of db
    .prepare('SELECT symbol, date, close FROM price_history WHERE date >= ? ORDER BY symbol, date')
    .all(from) as Row[])
    (history[String(r.symbol)] ??= []).push([String(r.date), Number(r.close)]);
  const needed = neededSymbols();
  const state = fetchState();
  const now = Date.now();
  // what is held now, to tell the page how fresh its prices are and which ones Yahoo doesn't give
  const qty = new Map<string, number>();
  for (const t of trades)
    qty.set(t.symbol, (qty.get(t.symbol) ?? 0) + (t.side === 'buy' ? t.quantity : -t.quantity));
  const held = [...qty].filter(([, q]) => q > 1e-9).map(([sym]) => sym);
  const fetched = held.map((sym) => quotes[sym]?.fetchedAt).filter((x): x is string => !!x);
  return {
    trades,
    // T212 dividends carry the T212 ticker: give them the Yahoo symbol, like the trades
    cash: listCash().map((c) =>
      c.broker === 't212' ? { ...c, symbol: t212Symbol().get(c.symbol) ?? c.symbol } : c,
    ),
    quotes,
    history,
    // symbols in a back-off (failed / unknown) don't count, so the page stops polling for them
    stale: needed.some((s) => needsFetch(state.get(s) ?? {}, now)),
    pricesAsOf: fetched.toSorted()[0],
    priceProblems: held.filter((sym) => !quotes[sym] || state.get(sym)?.attempt === 'failed'),
    fioCash: fioBalances(),
  };
}

// ---------- import ----------
/** Imports a Fio e-Broker export; anything else (e.g. the old Yahoo portfolio CSV) is turned away. */
export async function importCsv(text: string, { force = false } = {}): Promise<ImportSummary> {
  const reason = notFioReason(text);
  if (reason) throw new Error(reason);
  return isFioCashCsv(text) ? importFioBalances(text) : importFio(text, force);
}

/** The cash export ("Peníze"): its balances replace the stored ones (only the latest matters). */
function importFioBalances(text: string): ImportSummary {
  const parsed = parseFioBalances(text);
  if (!parsed) throw new Error('V souboru nejsou žádné zůstatky.');
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('fio_cash', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(JSON.stringify(parsed));
  return { imported: 0, cash: 0, unknown: [], failed: [], balances: parsed.balances };
}

/** The latest Fio cash balances, if a cash export was ever imported. */
function fioBalances(): FioBalances | undefined {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'fio_cash'").get() as Row | undefined;
  if (!row) return undefined;
  try {
    return JSON.parse(String(row.value)) as FioBalances;
  } catch {
    return undefined;
  }
}

/**
 * The Fio e-Broker export (see the fio-ebroker-export skill): exact prices, fees and exchange rates.
 * Its trades replace every Fio trade and its dividends / taxes / fees every Fio cash row — each part only
 * when the file has some, so a trades-only export keeps the dividends and the other way round.
 */
async function importFio(text: string, force: boolean): Promise<ImportSummary> {
  const trades = parseFioCsv(text);
  const cash = parseFioCash(text);
  if (trades.length === 0 && cash.length === 0)
    throw new Error('V souboru nejsou žádné obchody ani dividendy.');
  if (trades.length && !force) {
    const stored = db
      .prepare("SELECT COUNT(*) AS n, MIN(date) AS first FROM trades WHERE source = 'fio-csv'")
      .get() as Row;
    const first = trades.reduce((m, t) => (t.date < m ? t.date : m), trades[0]!.date);
    const refuse = fioImportGuard(
      { count: Number(stored.n), first: stored.first ? String(stored.first) : undefined },
      { count: trades.length, first },
    );
    if (refuse) throw new Error(refuse);
  }
  const symbols = [...new Set(trades.map((t) => t.symbol))];
  const { unknown, failed } = await refresh(symbols);
  tx(() => {
    if (trades.length) replaceCsvTrades(trades);
    if (cash.length) replaceFioCash(cash);
  });
  return {
    imported: trades.length,
    cash: cash.length,
    unknown,
    failed,
  };
}

/** Adds a typed-in cash event (see `parseManualCash`). */
export const addManualCash = (c: Omit<CashEvent, 'id'>): number =>
  Number(
    db
      .prepare(
        'INSERT INTO cash_events (source, broker, symbol, date, kind, amount, currency, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(c.source, c.broker, c.symbol, c.date, c.kind, c.amount, c.currency, c.note ?? '').lastInsertRowid,
  );

/** Deletes a typed-in cash event; rows from imports and syncs can't be deleted this way. */
export const deleteManualCash = (id: number) => {
  const r = db.prepare("DELETE FROM cash_events WHERE id = ? AND source = 'manual'").run(id);
  if (Number(r.changes) === 0) throw new Error('Smazat jde jen ručně přidaný řádek.');
};
