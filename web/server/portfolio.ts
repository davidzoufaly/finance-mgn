import type { ImportSummary, PortfolioData, Quote, Trade } from '../shared/types.ts';
import { fxSymbol, parseChart } from '../src/lib/yahoo.ts';
import { csvToTrades } from '../src/lib/yahooCsv.ts';
import { db, tx } from './db.ts';

type Row = Record<string, unknown>;

/** "Same money, same days" benchmarks: MSCI World and S&P 500, accumulating ETFs in EUR. */
export const BENCHMARKS = ['EUNL.DE', 'SXR8.DE'] as const;
const STALE_MS = 15 * 60 * 1000;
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
});

export const listTrades = (): Trade[] =>
  (db.prepare('SELECT * FROM trades ORDER BY date, id').all() as Row[]).map(toTrade);

/** The CSV is the source of truth for Fio: an import replaces every CSV trade, in one transaction. */
export const replaceCsvTrades = (rows: Omit<Trade, 'id'>[]) =>
  tx(() => {
    db.prepare("DELETE FROM trades WHERE source = 'yahoo-csv'").run();
    const ins = db.prepare(
      `INSERT INTO trades (source, broker, symbol, date, side, quantity, price, currency, fee, fee_currency, fee_estimated)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const t of rows)
      ins.run(t.source, t.broker, t.symbol, t.date, t.side, t.quantity, t.price, t.currency, t.fee, t.feeCurrency, t.feeEstimated ? 1 : 0);
  });

// ---------- settings ----------
export const getPortfolioSettings = (): { skipSymbols: string[] } => {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'portfolio'").get() as Row | undefined;
  return { skipSymbols: ['EWG.L'], ...(row ? (JSON.parse(String(row.value)) as object) : {}) };
};

export const savePortfolioSettings = (s: { skipSymbols: string[] }) =>
  db
    .prepare("INSERT INTO settings (key, value) VALUES ('portfolio', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(JSON.stringify(s));

// ---------- price cache ----------
const quoteRows = () => db.prepare('SELECT * FROM quotes').all() as Row[];

const lastClose = (symbol: string) =>
  (db.prepare('SELECT date, close FROM price_history WHERE symbol = ? ORDER BY date DESC LIMIT 1').get(symbol) as Row | undefined)
    ?.date as string | undefined;

const isStale = (fetchedAt: unknown) => typeof fetchedAt !== 'string' || Date.now() - Date.parse(fetchedAt) > STALE_MS;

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
    db.prepare(
      `INSERT INTO quotes (symbol, price, previous_close, currency, price_divisor, fetched_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(symbol) DO UPDATE SET price = excluded.price, previous_close = excluded.previous_close,
       currency = excluded.currency, price_divisor = excluded.price_divisor, fetched_at = excluded.fetched_at`,
    ).run(symbol, d.price, Number.isFinite(d.previousClose) ? d.previousClose : null, d.currency, d.priceDivisor, new Date().toISOString());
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
const FULL = () => `period1=0&period2=${Math.floor(Date.now() / 1000)}`;

const refreshOne = async (symbol: string): Promise<'ok' | 'unknown' | 'failed'> => {
  const last = lastClose(symbol);
  const from = last ? Math.floor((Date.parse(`${last}T00:00:00Z`) - 7 * 86_400_000) / 1000) : 0;
  const r = await fetchChart(symbol, last ? `period1=${from}&period2=${Math.floor(Date.now() / 1000)}` : FULL());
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
  store(symbol, d, false);
  return 'ok';
};

/** Fetches stale symbols (or all with `force`) from Yahoo; a failed fetch keeps the cache. */
export async function refresh(symbols: string[], { force = false } = {}): Promise<{ unknown: string[]; failed: string[] }> {
  const fetched = new Map(quoteRows().map((q) => [String(q.symbol), q.fetched_at]));
  const todo = [...new Set(symbols)].filter((s) => force || isStale(fetched.get(s)));
  const unknown: string[] = [];
  const failed: string[] = [];
  for (let i = 0; i < todo.length; i += PARALLEL) {
    const batch = todo.slice(i, i + PARALLEL);
    const res = await Promise.all(batch.map(refreshOne));
    res.forEach((r, j) => {
      if (r === 'unknown') unknown.push(batch[j]!);
      if (r === 'failed') failed.push(batch[j]!);
    });
  }
  return { unknown, failed };
}

/** Every symbol the page needs: traded ones, the benchmarks and the Kč rates of all trade currencies. */
const neededSymbols = () => {
  const trades = listTrades();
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
  for (const r of db.prepare('SELECT symbol, date, close FROM price_history ORDER BY symbol, date').all() as Row[])
    (history[String(r.symbol)] ??= []).push([String(r.date), Number(r.close)]);
  const needed = neededSymbols();
  return {
    trades: listTrades(),
    quotes,
    history,
    skipSymbols: getPortfolioSettings().skipSymbols,
    stale: needed.some((s) => isStale(quotes[s]?.fetchedAt)),
  };
}

// ---------- import ----------
export async function importCsv(text: string): Promise<ImportSummary> {
  const skip = getPortfolioSettings().skipSymbols;
  // check the file before asking Yahoo anything (throws on a wrong file; nothing is stored then)
  const symbols = [...new Set(csvToTrades(text, {}, skip).trades.map((t) => t.symbol))];
  // learn each symbol's currency (and pence) from Yahoo; symbols it can't reach fall back to the suffix
  const { unknown } = await refresh(symbols);
  const known: Record<string, { currency: string; priceDivisor: number }> = {};
  for (const q of quoteRows()) known[String(q.symbol)] = { currency: String(q.currency), priceDivisor: Number(q.price_divisor) };
  const { trades, summary } = csvToTrades(text, known, skip);
  replaceCsvTrades(trades);
  return { ...summary, unknown: unknown.filter((s) => trades.some((t) => t.symbol === s)) };
}
