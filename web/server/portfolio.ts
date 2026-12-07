import type { CashEvent, ImportSummary, PortfolioData, Quote, Trade } from '../shared/types.ts';
import { fxSymbol, needsFetch, parseChart } from '../src/lib/yahoo.ts';
import { isFioCsv, parseFioCash, parseFioCsv } from '../src/lib/fioCsv.ts';
import { adjustForSplits } from '../src/lib/splits.ts';
import { applyMapping } from '../src/lib/t212.ts';
import { csvToTrades } from '../src/lib/yahooCsv.ts';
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
  ...(typeof r.fx_czk === 'number' && r.fx_czk > 0 ? { fxCzk: r.fx_czk } : {}),
});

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
  }));

/** Replaces every Fio dividend / tax / fee row (the Fio export is their source). */
const replaceFioCash = (rows: Omit<CashEvent, 'id'>[]) =>
  tx(() => {
    db.prepare("DELETE FROM cash_events WHERE broker = 'fio'").run();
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

/**
 * A file import is the source of truth for Fio: it replaces every Fio trade (from either the Yahoo or the
 * Fio export), in one transaction.
 */
export const replaceCsvTrades = (rows: Omit<Trade, 'id'>[]) =>
  tx(() => {
    db.prepare("DELETE FROM trades WHERE broker = 'fio'").run();
    const ins = db.prepare(
      `INSERT INTO trades (source, broker, symbol, date, side, quantity, price, currency, fee, fee_currency, fee_estimated, fx_czk)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      );
  });

// ---------- settings ----------
export const getPortfolioSettings = (): { skipSymbols: string[] } => {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'portfolio'").get() as Row | undefined;
  return { skipSymbols: ['EWG.L'], ...(row ? (JSON.parse(String(row.value)) as object) : {}) };
};

export const savePortfolioSettings = (s: { skipSymbols: string[] }) =>
  db
    .prepare(
      "INSERT INTO settings (key, value) VALUES ('portfolio', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(JSON.stringify(s));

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
  const get = db.prepare('SELECT close FROM price_history WHERE symbol = ? AND date = ?');
  return closes.some(([date, close]) => {
    const old = (get.get(symbol, date) as Row | undefined)?.close;
    return typeof old === 'number' && Math.abs(close - old) > Math.abs(old) * 0.01;
  });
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
  const history: Record<string, [string, number][]> = {};
  for (const r of db
    .prepare('SELECT symbol, date, close FROM price_history ORDER BY symbol, date')
    .all() as Row[])
    (history[String(r.symbol)] ??= []).push([String(r.date), Number(r.close)]);
  const needed = neededSymbols();
  const state = fetchState();
  const now = Date.now();
  return {
    // raw trades (Fio export, T212) in today's shares
    trades: adjustForSplits(mappedTrades().trades, allSplits()),
    cash: listCash(),
    quotes,
    history,
    skipSymbols: getPortfolioSettings().skipSymbols,
    // symbols in a back-off (failed / unknown) don't count, so the page stops polling for them
    stale: needed.some((s) => needsFetch(state.get(s) ?? {}, now)),
  };
}

// ---------- import ----------
export async function importCsv(text: string): Promise<ImportSummary> {
  const skip = getPortfolioSettings().skipSymbols;
  if (isFioCsv(text)) return importFio(text, skip);
  // check the file before asking Yahoo anything (throws on a wrong file; nothing is stored then)
  const symbols = [...new Set(csvToTrades(text, {}, skip).trades.map((t) => t.symbol))];
  // learn each symbol's currency (and pence) from Yahoo; symbols it can't reach fall back to the suffix
  const { unknown, failed } = await refresh(symbols);
  const known: Record<string, { currency: string; priceDivisor: number }> = {};
  for (const q of quoteRows())
    known[String(q.symbol)] = { currency: String(q.currency), priceDivisor: Number(q.price_divisor) };
  const { trades, summary } = csvToTrades(text, known, skip);
  replaceCsvTrades(trades);
  const traded = (s: string) => trades.some((t) => t.symbol === s);
  return { ...summary, unknown: unknown.filter(traded), failed: failed.filter(traded) };
}

/**
 * The Fio e-Broker export (see the fio-ebroker-export skill): exact prices, fees and exchange rates.
 * Its trades replace every Fio trade and its dividends / taxes / fees every Fio cash row — each part only
 * when the file has some, so a trades-only export keeps the dividends and the other way round.
 */
async function importFio(text: string, skip: string[]): Promise<ImportSummary> {
  const all = parseFioCsv(text);
  const trades = all.filter((t) => !skip.includes(t.symbol));
  const cash = parseFioCash(text);
  if (trades.length === 0 && cash.length === 0)
    throw new Error('V souboru nejsou žádné obchody ani dividendy.');
  const symbols = [...new Set(trades.map((t) => t.symbol))];
  const { unknown, failed } = await refresh(symbols);
  tx(() => {
    if (trades.length) replaceCsvTrades(trades);
    if (cash.length) replaceFioCash(cash);
  });
  return {
    imported: trades.length,
    cash: cash.length,
    watchlist: 0,
    skipped: [...new Set(all.filter((t) => skip.includes(t.symbol)).map((t) => t.symbol))],
    unknown,
    failed,
  };
}
