import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../db.ts';
import type { WatchAction, WatchItem } from '../../shared/types.ts';

type Row = Record<string, unknown>;

const toItem = (r: Row): WatchItem => ({
  id: Number(r.id),
  symbol: String(r.symbol),
  action: r.action as WatchAction,
  note: String(r.note),
  active: Number(r.active) === 1,
  position: Number(r.position),
  targetPrice: r.target_price === null || r.target_price === undefined ? null : Number(r.target_price),
  addedAt: String(r.added_at),
  doneAt: r.done_at === null ? null : String(r.done_at),
  donePrice: r.done_price === null ? null : Number(r.done_price),
  doneCurrency: r.done_currency === null ? null : String(r.done_currency),
});

/** The watchlist table, on an open database. Sync, like node:sqlite; refusals throw Czech messages. */
export function makeWatchlistStore(db: DatabaseSync) {
  const get = (id: number): WatchItem => {
    const r = db.prepare('SELECT * FROM watchlist WHERE id = ?').get(id) as Row | undefined;
    if (!r) throw new Error('Položka nenalezena.');
    return toItem(r);
  };

  const refuseOpen = (symbol: string) => {
    if (db.prepare('SELECT 1 FROM watchlist WHERE symbol = ? AND done_at IS NULL').get(symbol))
      throw new Error(`${symbol} už na watchlistu je.`);
  };

  /** Behind every open item: where a new one, or one moved between the lists, goes. */
  const nextPosition = (): number =>
    Number((db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM watchlist').get() as Row).p);

  return {
    list: (): WatchItem[] => (db.prepare('SELECT * FROM watchlist ORDER BY id').all() as Row[]).map(toItem),

    openSymbols: (): string[] =>
      (db.prepare('SELECT symbol FROM watchlist WHERE done_at IS NULL ORDER BY id').all() as Row[]).map((r) =>
        String(r.symbol),
      ),

    /** `symbol` upper case (the callers parse it). */
    add(symbol: string, action: WatchAction, today: string): number {
      refuseOpen(symbol);
      const r = db
        .prepare('INSERT INTO watchlist (symbol, action, added_at, position) VALUES (?, ?, ?, ?)')
        .run(symbol, action, today, nextPosition());
      return Number(r.lastInsertRowid);
    },

    /** `targetPrice: null` clears it; a field left out keeps its value. */
    update(
      id: number,
      patch: { action?: WatchAction; note?: string; active?: boolean; targetPrice?: number | null },
    ): void {
      const item = get(id);
      const active = patch.active ?? item.active;
      // moved to the other list: to its bottom, the lowest priority
      const position = active === item.active ? item.position : nextPosition();
      db.prepare(
        'UPDATE watchlist SET action = ?, note = ?, active = ?, position = ?, target_price = ? WHERE id = ?',
      ).run(
        patch.action ?? item.action,
        patch.note ?? item.note,
        active ? 1 : 0,
        position,
        patch.targetPrice === undefined ? item.targetPrice : patch.targetPrice,
        id,
      );
    },

    /** Puts the items in this order (first = top priority); ids not given keep their place behind them. */
    reorder(ids: number[]): void {
      if (new Set(ids).size !== ids.length) throw new Error('Položka je v pořadí dvakrát.');
      for (const id of ids) get(id);
      transaction(db, () => {
        const set = db.prepare('UPDATE watchlist SET position = ? WHERE id = ?');
        ids.forEach((id, i) => set.run(i + 1, id));
        const rest = (
          db.prepare('SELECT id FROM watchlist ORDER BY position, id').all() as Row[]
        ).map((r) => Number(r.id)).filter((id) => !ids.includes(id));
        rest.forEach((id, i) => set.run(ids.length + i + 1, id));
      });
    },

    /** Moves the item to Hotovo with today's date and the cached price of its symbol (when there is one). */
    markDone(id: number, today: string): void {
      const item = get(id);
      const q = db.prepare('SELECT price, currency FROM quotes WHERE symbol = ?').get(item.symbol) as
        | Row
        | undefined;
      db.prepare('UPDATE watchlist SET done_at = ?, done_price = ?, done_currency = ? WHERE id = ?').run(
        today,
        q ? Number(q.price) : null,
        q ? String(q.currency) : null,
        id,
      );
    },

    reopen(id: number): void {
      const item = get(id);
      if (item.doneAt === null) return;
      refuseOpen(item.symbol);
      db.prepare('UPDATE watchlist SET done_at = NULL, done_price = NULL, done_currency = NULL WHERE id = ?').run(
        id,
      );
    },

    /** The free ideas note next to the lists (themes, not one company: "solid state batteries"). */
    notes: (): string => {
      const r = db.prepare("SELECT value FROM settings WHERE key = 'watchlist_notes'").get() as Row | undefined;
      return r ? String(r.value) : '';
    },
    saveNotes(text: string): void {
      db.prepare(
        "INSERT INTO settings (key, value) VALUES ('watchlist_notes', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ).run(text);
    },

    remove(id: number): void {
      get(id);
      db.prepare('DELETE FROM watchlist WHERE id = ?').run(id);
    },
  };
}

export type WatchlistStore = ReturnType<typeof makeWatchlistStore>;
