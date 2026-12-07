import type { T212Instrument, T212Status } from '../shared/types.ts';
import {
  dividendsToCash,
  fillsToTrades,
  guessYahooSymbol,
  pickYahooSymbol,
  t212Error,
} from '../src/lib/t212.ts';
import { db, tx } from './db.ts';
import { yahooCurrency } from './portfolio.ts';

type Row = Record<string, unknown>;

const BASE = () => process.env.T212_BASE ?? 'https://live.trading212.com/api/v0';
const SYNC_EVERY_MS = 15 * 60 * 1000;
/** after a failed sync, wait this long before the background tries again */
const ERROR_BACKOFF_MS = 5 * 60 * 1000;

export const t212Configured = () => Boolean(process.env.T212_API_KEY && process.env.T212_API_SECRET);

class T212Failure extends Error {}

/** GET a T212 path (relative to the API base, or a `nextPagePath` from a previous page). */
async function get(path: string): Promise<unknown> {
  const base = new URL(BASE());
  const url = path.startsWith(base.pathname) ? new URL(path, base.origin) : new URL(BASE() + path);
  const auth = Buffer.from(`${process.env.T212_API_KEY}:${process.env.T212_API_SECRET}`).toString('base64');
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new T212Failure('Trading 212 neodpovídá.');
  }
  if (!res.ok) throw new T212Failure(t212Error(res.status, await res.text().catch(() => ''), url.pathname));
  return res.json();
}

// ---------- state ----------
const getState = <T>(key: string): T | undefined => {
  const r = db.prepare('SELECT value FROM t212_state WHERE key = ?').get(key) as Row | undefined;
  return r ? (JSON.parse(String(r.value)) as T) : undefined;
};
const setState = (key: string, value: unknown) =>
  value === undefined
    ? db.prepare('DELETE FROM t212_state WHERE key = ?').run(key)
    : db
        .prepare(
          'INSERT INTO t212_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        )
        .run(key, JSON.stringify(value));

export const listInstruments = (): T212Instrument[] =>
  (db.prepare('SELECT * FROM t212_instruments ORDER BY ticker').all() as Row[]).map((r) => ({
    ticker: String(r.ticker),
    name: String(r.name),
    isin: String(r.isin),
    currency: String(r.currency),
    yahoo: r.yahoo === null ? null : String(r.yahoo),
    auto: Number(r.yahoo_auto) === 1,
  }));

export const setMapping = (ticker: string, symbol: string | null) =>
  db.prepare('UPDATE t212_instruments SET yahoo = ?, yahoo_auto = 0 WHERE ticker = ?').run(symbol, ticker);

export function t212Status(): T212Status {
  return {
    configured: t212Configured(),
    syncedAt: getState<string>('synced_at'),
    error: getState<{ message: string }>('error')?.message,
    cash: getState<{ available: number; currency: string }>('cash'),
    instruments: listInstruments(),
    positions: getState<{ ticker: string; quantity: number }[]>('positions') ?? [],
    positionsKnown: getState<unknown>('positions') !== undefined,
  };
}

// ---------- sync ----------
interface InstrumentJson {
  ticker?: string;
  isin?: string;
  name?: string;
  currency?: string;
}

const upsertInstrument = (i: InstrumentJson) => {
  if (!i.ticker) return;
  db.prepare(
    `INSERT INTO t212_instruments (ticker, isin, name, currency) VALUES (?, ?, ?, ?)
     ON CONFLICT(ticker) DO UPDATE SET isin = excluded.isin, name = excluded.name, currency = excluded.currency`,
  ).run(i.ticker, i.isin ?? '', i.name ?? '', i.currency ?? '');
};

/** Finds a Yahoo symbol for instruments without one: the ticker's guess and Yahoo's ISIN search, in the right currency. */
async function mapNewInstruments() {
  for (const i of listInstruments().filter((x) => x.yahoo === null && x.auto)) {
    const names = new Set<string>();
    const guess = guessYahooSymbol(i.ticker);
    if (guess) names.add(guess);
    if (i.isin) {
      try {
        const res = await fetch(
          `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(i.isin)}&quotesCount=10&newsCount=0`,
          { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) },
        );
        const json = (await res.json()) as { quotes?: { symbol?: string }[] };
        for (const q of json.quotes ?? []) if (q.symbol) names.add(q.symbol);
      } catch {
        // Yahoo down: try the guess only
      }
    }
    const candidates: { symbol: string; currency: string }[] = [];
    for (const symbol of [...names].slice(0, 6)) {
      const currency = await yahooCurrency(symbol);
      if (currency) candidates.push({ symbol, currency });
    }
    // T212 quotes London in pence (GBX); Yahoo's parsed currency is GBP
    const currency = i.currency === 'GBX' || i.currency === 'GBp' ? 'GBP' : i.currency;
    const pick = pickYahooSymbol(i.ticker, currency, candidates);
    if (pick)
      db.prepare('UPDATE t212_instruments SET yahoo = ?, yahoo_auto = 1 WHERE ticker = ?').run(
        pick,
        i.ticker,
      );
  }
}

/**
 * A history page; when a saved cursor fails for any reason but the rate limit (expired, invalid), it's
 * forgotten so the next sync starts from the newest page instead of failing forever.
 */
async function getPage(path: string, cursorKey: string, start: string): Promise<unknown> {
  try {
    return await get(path);
  } catch (e) {
    if (path !== start && e instanceof T212Failure && !e.message.includes('omezuje'))
      setState(cursorKey, undefined);
    throw e;
  }
}

/** at most 20 history requests a minute: one every 3.1 s keeps a long first read under the limit */
const PAGE_GAP_MS = 3100;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Order history, newest first, page by page. Until the whole history has been read once, a sync goes on
 * from the page it stopped at (the saved cursor), so a long history finishes over a few syncs. After
 * that, a sync starts at the newest page and stops at the first page of only known fills. A fill is
 * stored once even when two syncs overlap (unique key + INSERT OR IGNORE).
 */
async function syncOrders(counter: { added: number }): Promise<void> {
  const complete = getState<boolean>('history_complete') === true;
  const ins = db.prepare(
    `INSERT OR IGNORE INTO trades (source, broker, symbol, date, side, quantity, price, currency, fee, fee_currency, fee_estimated, external_key, time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  );
  // fills stored before times were kept get theirs
  const setTime = db.prepare(
    "UPDATE trades SET time = ? WHERE source = 't212' AND external_key = ? AND time IS NULL",
  );
  let path: string | null = complete
    ? '/equity/history/orders?limit=50'
    : (getState<string>('history_cursor') ?? '/equity/history/orders?limit=50');
  let first = true;
  while (path) {
    if (!first) await sleep(PAGE_GAP_MS);
    first = false;
    const page = (await getPage(path, 'history_cursor', '/equity/history/orders?limit=50')) as {
      items?: { order?: { instrument?: InstrumentJson } }[];
      nextPagePath?: string | null;
    };
    const items = page.items ?? [];
    const trades = fillsToTrades(items);
    let fresh = 0;
    tx(() => {
      for (const it of items)
        if (it.order && (it.order as { status?: string }).status !== 'CANCELLED')
          upsertInstrument(it.order.instrument ?? {});
      for (const t of trades)
        fresh += Number(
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
            t.externalKey,
            t.time ?? null,
          ).changes,
        );
      for (const t of trades) if (t.time) setTime.run(t.time, t.externalKey);
    });
    counter.added += fresh;
    const next = page.nextPagePath ?? null;
    if (!complete) {
      // remember where to go on if the next page fails (429)
      if (next) setState('history_cursor', next);
      else {
        setState('history_complete', true);
        setState('history_cursor', undefined);
      }
    }
    path = complete && trades.length > 0 && fresh === 0 ? null : next;
  }
}

/**
 * Dividend history (scope history:dividends), paged like the orders: resumes from its saved cursor until
 * read once in full, after that stops at the first page of only known payouts.
 */
async function syncDividends(counter: { added: number }): Promise<void> {
  const complete = getState<boolean>('div_complete') === true;
  const ins = db.prepare(
    `INSERT OR IGNORE INTO cash_events (source, broker, symbol, date, kind, amount, currency, external_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const start = '/equity/history/dividends?limit=50';
  let path: string | null = complete ? start : (getState<string>('div_cursor') ?? start);
  let first = true;
  while (path) {
    if (!first) await sleep(PAGE_GAP_MS);
    first = false;
    const page = (await getPage(path, 'div_cursor', start)) as {
      items?: unknown[];
      nextPagePath?: string | null;
    };
    const rows = dividendsToCash(page.items ?? []);
    let fresh = 0;
    tx(() => {
      for (const c of rows)
        fresh += Number(
          ins.run(c.source, c.broker, c.symbol, c.date, c.kind, c.amount, c.currency, c.externalKey).changes,
        );
    });
    counter.added += fresh;
    const next = page.nextPagePath ?? null;
    if (!complete) {
      if (next) setState('div_cursor', next);
      else {
        setState('div_complete', true);
        setState('div_cursor', undefined);
      }
    }
    path = complete && rows.length > 0 && fresh === 0 ? null : next;
  }
}

/** Pulls orders, cash and positions from Trading 212. Keeps what it got when something fails midway. */
export async function syncT212(): Promise<{ added: number; error?: string }> {
  if (!t212Configured()) return { added: 0, error: 'Trading 212 není nastavený.' };
  const counter = { added: 0 };
  try {
    // cash and positions first: a rate limit on the (long) history mustn't block them
    const summary = (await get('/equity/account/summary')) as {
      currency?: string;
      cash?: { availableToTrade?: number };
    };
    setState('cash', {
      available: Number(summary.cash?.availableToTrade ?? 0),
      currency: summary.currency ?? '',
    });
    const positions = (await get('/equity/positions')) as {
      quantity?: number;
      instrument?: InstrumentJson;
    }[];
    tx(() => {
      for (const p of positions) upsertInstrument(p.instrument ?? {});
    });
    setState(
      'positions',
      positions
        .filter((p) => p.instrument?.ticker)
        .map((p) => ({ ticker: p.instrument!.ticker!, quantity: Number(p.quantity) })),
    );
    await syncOrders(counter);
    await syncDividends(counter);
    await mapNewInstruments();
    setState('synced_at', new Date().toISOString());
    setState('error', undefined);
    return { added: counter.added };
  } catch (e) {
    const message = e instanceof T212Failure ? e.message : `Trading 212: ${(e as Error).message}`;
    setState('error', { message, at: new Date().toISOString() });
    return { added: counter.added, error: message };
  }
}

let running: Promise<{ added: number; error?: string }> | null = null;
/** One sync at a time: the button joins a sync that is already running instead of starting another. */
export function syncT212Once(): Promise<{ added: number; error?: string }> {
  running ??= syncT212().finally(() => {
    running = null;
  });
  return running;
}
export const t212Syncing = () => running !== null;
/** Syncs in the background when configured, not synced for 15 min, and not right after an error. */
export function syncT212InBackground() {
  if (!t212Configured() || running) return;
  const synced = getState<string>('synced_at');
  const err = getState<{ at: string }>('error');
  if (synced && Date.now() - Date.parse(synced) < SYNC_EVERY_MS) return;
  if (err && Date.now() - Date.parse(err.at) < ERROR_BACKOFF_MS) return;
  void syncT212Once();
}
