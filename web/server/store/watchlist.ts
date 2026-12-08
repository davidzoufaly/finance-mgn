import type { DatabaseSync } from 'node:sqlite';
import type { WatchAction, WatchItem } from '../../shared/types.ts';

type Row = Record<string, unknown>;

const toItem = (r: Row): WatchItem => ({
  id: Number(r.id),
  symbol: String(r.symbol),
  action: r.action as WatchAction,
  note: String(r.note),
  active: Number(r.active) === 1,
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
        .prepare('INSERT INTO watchlist (symbol, action, added_at) VALUES (?, ?, ?)')
        .run(symbol, action, today);
      return Number(r.lastInsertRowid);
    },

    update(id: number, patch: { action?: WatchAction; note?: string; active?: boolean }): void {
      const item = get(id);
      db.prepare('UPDATE watchlist SET action = ?, note = ?, active = ? WHERE id = ?').run(
        patch.action ?? item.action,
        patch.note ?? item.note,
        (patch.active ?? item.active) ? 1 : 0,
        id,
      );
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

    remove(id: number): void {
      get(id);
      db.prepare('DELETE FROM watchlist WHERE id = ?').run(id);
    },
  };
}

export type WatchlistStore = ReturnType<typeof makeWatchlistStore>;
