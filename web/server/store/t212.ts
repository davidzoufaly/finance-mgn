import type { DatabaseSync } from 'node:sqlite';
import type { T212Instrument } from '../../shared/types.ts';
import type { dividendsToCash, fillsToTrades } from '../../src/lib/t212.ts';
import { transaction } from '../db.ts';

type Row = Record<string, unknown>;

export interface InstrumentJson {
  ticker?: string;
  isin?: string;
  name?: string;
  currency?: string;
}

/** Trading 212 tables (instruments, sync state) and its writes into trades / cash_events. Sync, like node:sqlite. */
export function makeT212Store(db: DatabaseSync) {
  const tx = <T>(fn: () => T) => transaction(db, fn);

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

  const listInstruments = (): T212Instrument[] =>
    (db.prepare('SELECT * FROM t212_instruments ORDER BY ticker').all() as Row[]).map((r) => ({
      ticker: String(r.ticker),
      name: String(r.name),
      isin: String(r.isin),
      currency: String(r.currency),
      yahoo: r.yahoo === null ? null : String(r.yahoo),
      auto: Number(r.yahoo_auto) === 1,
    }));

  /** A mapping typed in by hand: auto-mapping leaves it alone from now on. */
  const setMapping = (ticker: string, symbol: string | null) =>
    db.prepare('UPDATE t212_instruments SET yahoo = ?, yahoo_auto = 0 WHERE ticker = ?').run(symbol, ticker);

  /** A mapping found by the sync. */
  const setAutoMapping = (ticker: string, symbol: string) =>
    db.prepare('UPDATE t212_instruments SET yahoo = ?, yahoo_auto = 1 WHERE ticker = ?').run(symbol, ticker);

  const upsertInstrument = (i: InstrumentJson) => {
    if (!i.ticker) return;
    db.prepare(
      `INSERT INTO t212_instruments (ticker, isin, name, currency) VALUES (?, ?, ?, ?)
       ON CONFLICT(ticker) DO UPDATE SET isin = excluded.isin, name = excluded.name, currency = excluded.currency`,
    ).run(i.ticker, i.isin ?? '', i.name ?? '', i.currency ?? '');
  };

  const savePositions = (positions: { quantity?: number; instrument?: InstrumentJson }[]) =>
    tx(() => {
      for (const p of positions) upsertInstrument(p.instrument ?? {});
      setState(
        'positions',
        positions
          .filter((p) => p.instrument?.ticker)
          .map((p) => ({ ticker: p.instrument!.ticker!, quantity: Number(p.quantity) })),
      );
    });

  /** One page of order history: its instruments and fills; returns how many fills were new. */
  const saveOrders = (
    items: { order?: { instrument?: InstrumentJson; status?: string } }[],
    trades: ReturnType<typeof fillsToTrades>,
  ) => {
    const ins = db.prepare(
      `INSERT OR IGNORE INTO trades (source, broker, symbol, date, side, quantity, price, currency, fee, fee_currency, fee_estimated, external_key, time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    );
    // fills stored before times were kept get theirs
    const setTime = db.prepare(
      "UPDATE trades SET time = ? WHERE source = 't212' AND external_key = ? AND time IS NULL",
    );
    let fresh = 0;
    tx(() => {
      for (const it of items)
        if (it.order && it.order.status !== 'CANCELLED') upsertInstrument(it.order.instrument ?? {});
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
    return fresh;
  };

  /** One page of dividends; returns how many were new. */
  const saveDividends = (rows: ReturnType<typeof dividendsToCash>) => {
    const ins = db.prepare(
      `INSERT OR IGNORE INTO cash_events (source, broker, symbol, date, kind, amount, currency, external_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let fresh = 0;
    tx(() => {
      for (const c of rows)
        fresh += Number(
          ins.run(c.source, c.broker, c.symbol, c.date, c.kind, c.amount, c.currency, c.externalKey).changes,
        );
    });
    return fresh;
  };

  return {
    getState,
    setState,
    listInstruments,
    setMapping,
    setAutoMapping,
    savePositions,
    saveOrders,
    saveDividends,
  };
}

export type T212Store = ReturnType<typeof makeT212Store>;
