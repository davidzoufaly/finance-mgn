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
        position: 1,
        targetPrice: null,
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

  it('sets the price to act at, keeps it on other changes and clears it with null', () => {
    const id = store.add('META', 'buy', '2026-12-01');
    store.update(id, { targetPrice: 612.5 });
    expect(store.list()[0]?.targetPrice).toBe(612.5);
    store.update(id, { note: 'x' });
    expect(store.list()[0]?.targetPrice).toBe(612.5);
    store.update(id, { targetPrice: null });
    expect(store.list()[0]?.targetPrice).toBeNull();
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

  it('puts a new item at the bottom, the lowest priority', () => {
    store.add('META', 'buy', '2026-12-08');
    store.add('ASML', 'buy', '2026-12-08');
    expect(store.list().map((i) => [i.symbol, i.position])).toEqual([
      ['META', 1],
      ['ASML', 2],
    ]);
  });

  it('reorders: the first id gets the top priority, the ids not given follow', () => {
    const a = store.add('META', 'buy', '2026-12-08');
    const b = store.add('ASML', 'buy', '2026-12-08');
    const c = store.add('NVDA', 'buy', '2026-12-08');
    store.reorder([c, a]);
    const pos = Object.fromEntries(store.list().map((i) => [i.id, i.position]));
    expect(pos).toEqual({ [c]: 1, [a]: 2, [b]: 3 });
  });

  it('refuses an order with an unknown or repeated id', () => {
    const a = store.add('META', 'buy', '2026-12-08');
    expect(() => store.reorder([a, 99])).toThrow('Položka nenalezena.');
    expect(() => store.reorder([a, a])).toThrow('Položka je v pořadí dvakrát.');
  });

  it('moves an item to the bottom when it changes list, and keeps its place otherwise', () => {
    const a = store.add('META', 'buy', '2026-12-08');
    const b = store.add('ASML', 'buy', '2026-12-08');
    store.update(a, { note: 'x' });
    expect(store.list().find((i) => i.id === a)?.position).toBe(1);
    store.update(a, { active: false });
    store.update(a, { active: true });
    const pos = Object.fromEntries(store.list().map((i) => [i.id, i.position]));
    expect(pos[a]).toBeGreaterThan(pos[b] ?? Infinity);
  });

  it('keeps the free ideas note, empty until written', () => {
    expect(store.notes()).toBe('');
    store.saveNotes('solid state batteries – najít firmy');
    expect(store.notes()).toBe('solid state batteries – najít firmy');
    store.saveNotes('');
    expect(store.notes()).toBe('');
  });
});
