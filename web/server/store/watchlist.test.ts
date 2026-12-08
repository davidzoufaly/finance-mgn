import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../db.ts';
import { makeWatchlistStore, type WatchlistStore } from './watchlist.ts';

let db: DatabaseSync;
let store: WatchlistStore;

beforeEach(() => {
  db = openDatabase(':memory:');
  store = makeWatchlistStore(db);
});

const quote = (symbol: string, price: number, currency: string) =>
  db
    .prepare(
      'INSERT INTO quotes (symbol, price, previous_close, currency, price_divisor, fetched_at) VALUES (?, ?, ?, ?, 1, ?)',
    )
    .run(symbol, price, price, currency, '2026-12-08T10:00:00Z');

describe('watchlist store', () => {
  it('adds an open, active item with an empty note', () => {
    const id = store.add('META', 'buy', '2026-12-08');
    expect(store.list()).toEqual([
      {
        id,
        symbol: 'META',
        action: 'buy',
        note: '',
        active: true,
        addedAt: '2026-12-08',
        doneAt: null,
        donePrice: null,
        doneCurrency: null,
      },
    ]);
    expect(store.openSymbols()).toEqual(['META']);
  });

  it('refuses a symbol that is already open', () => {
    store.add('META', 'buy', '2026-12-08');
    expect(() => store.add('META', 'buy', '2026-12-08')).toThrow('META už na watchlistu je.');
  });

  it('takes a symbol again once the earlier item is done', () => {
    const id = store.add('META', 'buy', '2026-12-01');
    store.markDone(id, '2026-12-08');
    expect(() => store.add('META', 'reduce', '2026-12-08')).not.toThrow();
    expect(store.openSymbols()).toEqual(['META']);
  });

  it("saves the day's price when an item is marked done", () => {
    quote('META', 690, 'USD');
    const id = store.add('META', 'reduce', '2026-12-01');
    store.markDone(id, '2026-12-08');
    expect(store.list()[0]).toMatchObject({ doneAt: '2026-12-08', donePrice: 690, doneCurrency: 'USD' });
  });

  it('marks done without a price when none is known', () => {
    const id = store.add('ASML', 'buy', '2026-12-01');
    store.markDone(id, '2026-12-08');
    expect(store.list()[0]).toMatchObject({ doneAt: '2026-12-08', donePrice: null, doneCurrency: null });
  });

  it('puts a done item back', () => {
    quote('META', 690, 'USD');
    const id = store.add('META', 'buy', '2026-12-01');
    store.markDone(id, '2026-12-08');
    store.reopen(id);
    expect(store.list()[0]).toMatchObject({ doneAt: null, donePrice: null, doneCurrency: null });
  });

  it('refuses to put an item back when the symbol is open again', () => {
    const id = store.add('META', 'buy', '2026-12-01');
    store.markDone(id, '2026-12-08');
    store.add('META', 'buy', '2026-12-08');
    expect(() => store.reopen(id)).toThrow('META už na watchlistu je.');
  });

  it('changes action, note and the active switch', () => {
    const id = store.add('META', 'buy', '2026-12-01');
    store.update(id, { action: 'reduce', note: 'až k 700 USD', active: false });
    expect(store.list()[0]).toMatchObject({ action: 'reduce', note: 'až k 700 USD', active: false });
    store.update(id, { active: true });
    expect(store.list()[0]).toMatchObject({ action: 'reduce', note: 'až k 700 USD', active: true });
  });

  it('removes an item', () => {
    const id = store.add('META', 'buy', '2026-12-01');
    store.remove(id);
    expect(store.list()).toEqual([]);
  });

  it('refuses an unknown id', () => {
    expect(() => store.remove(99)).toThrow('Položka nenalezena.');
    expect(() => store.update(99, { note: 'x' })).toThrow('Položka nenalezena.');
    expect(() => store.markDone(99, '2026-12-08')).toThrow('Položka nenalezena.');
    expect(() => store.reopen(99)).toThrow('Položka nenalezena.');
  });
});
