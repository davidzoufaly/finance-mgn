import type { DatabaseSync } from 'node:sqlite';
import type { CashEvent, FioBalances, PortfolioData, Quote, Trade } from '../../shared/types.ts';
import { fioImportGuard } from '../../src/lib/portfolio.ts';
import { adjustForSplits } from '../../src/lib/splits.ts';
import { applyMapping } from '../../src/lib/t212.ts';
import { fxSymbol, needsFetch, type parseChart, splitShifted } from '../../src/lib/yahoo.ts';
import { transaction } from '../db.ts';

type Row = Record<string, unknown>;
export type Chart = NonNullable<ReturnType<typeof parseChart>>;
export type FetchResult = 'ok' | 'unknown' | 'failed';

/** "Same money, same days" benchmarks: MSCI World, S&P 500 and STOXX Europe 600, accumulating ETFs in EUR. */
export const BENCHMARKS = ['EUNL.DE', 'SXR8.DE', 'XSX6.DE'] as const;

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

/** The symbols with shares held now (trades in today's shares, all brokers together). */
const heldOf = (trades: Trade[]) => {
  const qty = new Map<string, number>();
  for (const t of trades)
    qty.set(t.symbol, (qty.get(t.symbol) ?? 0) + (t.side === 'buy' ? t.quantity : -t.quantity));
  return [...qty].filter(([, q]) => q > 1e-9).map(([sym]) => sym);
};

/** The portfolio tables (trades, cash, Yahoo price cache), on an open database. Sync, like node:sqlite. */
export function makePortfolioStore(db: DatabaseSync) {
  const tx = <T>(fn: () => T) => transaction(db, fn);

  // ---------- trades ----------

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

  const listTrades = (): Trade[] =>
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
  const replaceCsvTrades = (rows: Omit<Trade, 'id'>[]) =>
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

  const recordAttempt = (symbol: string, result: FetchResult) =>
    result === 'ok'
      ? db.prepare('DELETE FROM price_attempts WHERE symbol = ?').run(symbol)
      : db
          .prepare(
            'INSERT INTO price_attempts (symbol, attempted_at, result) VALUES (?, ?, ?) ON CONFLICT(symbol) DO UPDATE SET attempted_at = excluded.attempted_at, result = excluded.result',
          )
          .run(symbol, new Date().toISOString(), result);

  /** Writes one symbol's quote and closes; `replace` swaps its whole history (after a split). */
  const store = (symbol: string, d: Chart, replace: boolean) =>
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

  const splitsChecked = (symbol: string) =>
    !!db.prepare('SELECT 1 FROM price_splits_checked WHERE symbol = ?').get(symbol);

  /** Stock splits per symbol, oldest first. */
  const allSplits = () => {
    const out: Record<string, [string, number][]> = {};
    for (const r of db
      .prepare('SELECT symbol, date, ratio FROM price_splits ORDER BY symbol, date')
      .all() as Row[])
      (out[String(r.symbol)] ??= []).push([String(r.date), Number(r.ratio)]);
    return out;
  };

  /** Symbols to fetch: the stale ones, or all with `force`. */
  const due = (symbols: string[], force: boolean) => {
    const state = fetchState();
    const now = Date.now();
    return [...new Set(symbols)].filter((s) => force || needsFetch(state.get(s) ?? {}, now));
  };

  /** The currencies cash is held or paid in: dividends and taxes, the Fio balances, the T212 account. */
  const cashCurrencies = () => {
    const t212 = db.prepare("SELECT value FROM t212_state WHERE key = 'cash'").get() as Row | undefined;
    let t212Currency = '';
    try {
      t212Currency = t212 ? String((JSON.parse(String(t212.value)) as { currency?: string }).currency ?? '') : '';
    } catch {
      // unreadable state: no T212 currency
    }
    return [
      ...(db.prepare('SELECT DISTINCT currency FROM cash_events').all() as Row[]).map((r) => String(r.currency)),
      ...(fioBalances()?.balances ?? []).map((b) => b.currency),
      t212Currency,
    ];
  };

  /**
   * Every symbol the page needs: traded ones, the benchmarks and the Kč rates of every currency it shows —
   * those of the trades, and of the cash (a currency may hold cash without ever having been traded).
   */
  /** The symbols the portfolio's own numbers use: traded ones, the benchmarks, exchange rates. */
  const portfolioSymbols = () => {
    const { trades: all, unmapped } = mappedTrades();
    // unmapped T212 tickers mean nothing to Yahoo
    const trades = all.filter((t) => !unmapped.includes(t.symbol));
    const currencies = new Set([
      ...trades.map((t) => t.currency),
      ...trades.map((t) => t.feeCurrency),
      ...cashCurrencies(),
      'EUR',
    ]);
    const fx = [...currencies].map((c) => (c ? fxSymbol(c) : null)).filter((s): s is string => s !== null);
    return [...new Set([...trades.map((t) => t.symbol), ...BENCHMARKS, ...fx])];
  };
  /** Every symbol to keep a price for: the portfolio's, and the open watchlist items' (the Watchlist tab). */
  const neededSymbols = () => {
    const watched = (
      db.prepare('SELECT symbol FROM watchlist WHERE done_at IS NULL').all() as Row[]
    ).map((r) => String(r.symbol));
    return [...new Set([...portfolioSymbols(), ...watched])];
  };

  const heldSymbols = () => heldOf(adjustForSplits(mappedTrades().trades, allSplits()));

  // ---------- Fio cash balances ----------
  /** The latest Fio cash balances, if a cash export was ever imported. */
  const fioBalances = (): FioBalances | undefined => {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'fio_cash'").get() as Row | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(String(row.value)) as FioBalances;
    } catch {
      return undefined;
    }
  };

  const saveFioBalances = (b: FioBalances) =>
    db
      .prepare(
        "INSERT INTO settings (key, value) VALUES ('fio_cash', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(JSON.stringify(b));

  // ---------- reads ----------
  /** Everything the page needs, from the cache only (fast, works offline). */
  const portfolioData = (): PortfolioData => {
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
    // only what the charts use: a watchlist symbol's history would grow the payload for nothing
    const charted = new Set(portfolioSymbols());
    const history: Record<string, [string, number][]> = {};
    for (const r of db
      .prepare('SELECT symbol, date, close FROM price_history WHERE date >= ? ORDER BY symbol, date')
      .all(from) as Row[])
      if (charted.has(String(r.symbol)))
        (history[String(r.symbol)] ??= []).push([String(r.date), Number(r.close)]);
    // the highs from before that window, so the page can tell how far a price is from its all-time high
    // (SQLite gives the bare `date` of the row holding the MAX)
    const earlierHigh: Record<string, [string, number]> = {};
    for (const r of db
      .prepare('SELECT symbol, date, MAX(close) AS high FROM price_history WHERE date < ? GROUP BY symbol')
      .all(from) as Row[])
      if (charted.has(String(r.symbol))) earlierHigh[String(r.symbol)] = [String(r.date), Number(r.high)];
    const needed = neededSymbols();
    const state = fetchState();
    const now = Date.now();
    // what is held now, to tell the page how fresh its prices are and which ones Yahoo doesn't give
    const held = heldOf(trades);
    const fetched = held.map((sym) => quotes[sym]?.fetchedAt).filter((x): x is string => !!x);
    const tickers = t212Symbol();
    return {
      trades,
      // T212 dividends carry the T212 ticker: give them the Yahoo symbol, like the trades
      cash: listCash().map((c) =>
        c.broker === 't212' ? { ...c, symbol: tickers.get(c.symbol) ?? c.symbol } : c,
      ),
      quotes,
      history,
      earlierHigh,
      // symbols in a back-off (failed / unknown) don't count, so the page stops polling for them
      stale: needed.some((s) => needsFetch(state.get(s) ?? {}, now)),
      pricesAsOf: fetched.toSorted()[0],
      priceProblems: held.filter((sym) => !quotes[sym] || state.get(sym)?.attempt === 'failed'),
      fioCash: fioBalances(),
    };
  };

  // ---------- import ----------
  /** Refuses an export that looks shorter than what is stored (unless forced); the reason, or undefined. */
  const importGuard = (trades: Omit<Trade, 'id'>[], cash: Omit<CashEvent, 'id'>[]) => {
    const check = (sql: string, rows: { date: string }[], what: string) => {
      if (rows.length === 0) return null; // this part isn't replaced, so it can't be cut short
      const stored = db.prepare(sql).get() as Row;
      const first = rows.reduce((m, t) => (t.date < m ? t.date : m), rows[0]!.date);
      return fioImportGuard(
        { count: Number(stored.n), first: stored.first ? String(stored.first) : undefined },
        { count: rows.length, first },
        what,
      );
    };
    return (
      check("SELECT COUNT(*) AS n, MIN(date) AS first FROM trades WHERE source = 'fio-csv'", trades, 'obchodů') ??
      check(
        "SELECT COUNT(*) AS n, MIN(date) AS first FROM cash_events WHERE broker = 'fio' AND source = 'fio-csv'",
        cash,
        'dividend, daní a poplatků',
      )
    );
  };

  /** Its trades replace every Fio trade and its cash rows every Fio cash row — each only when the file has some. */
  const replaceFio = (trades: Omit<Trade, 'id'>[], cash: Omit<CashEvent, 'id'>[]) =>
    tx(() => {
      if (trades.length) replaceCsvTrades(trades);
      if (cash.length) replaceFioCash(cash);
    });

  /** Adds a typed-in cash event (see `parseManualCash`). */
  const addManualCash = (c: Omit<CashEvent, 'id'>): number =>
    Number(
      db
        .prepare(
          'INSERT INTO cash_events (source, broker, symbol, date, kind, amount, currency, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(c.source, c.broker, c.symbol, c.date, c.kind, c.amount, c.currency, c.note ?? '')
        .lastInsertRowid,
    );

  /** Deletes a typed-in cash event; false when the row isn't one (imports and syncs can't be deleted this way). */
  const deleteManualCash = (id: number) =>
    Number(db.prepare("DELETE FROM cash_events WHERE id = ? AND source = 'manual'").run(id).changes) > 0;

  return {
    lastClose,
    recordAttempt,
    store,
    historyMoved,
    splitsChecked,
    due,
    neededSymbols,
    heldSymbols,
    saveFioBalances,
    portfolioData,
    importGuard,
    replaceFio,
    addManualCash,
    deleteManualCash,
  };
}

export type PortfolioStore = ReturnType<typeof makePortfolioStore>;
