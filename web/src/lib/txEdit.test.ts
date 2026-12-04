import { describe, expect, it } from 'vitest';
import type { Transaction } from '../../shared/types';
import { dayIndex, groupByDay, parseAmount, parseNumber, withField } from './txEdit';

const tx = (o: Partial<Transaction>): Transaction => ({
  id: 1, kind: 'expense', categoryId: 'A', amount: 100, date: '2026-01-01',
  bank: 'KB', description: 'd', note: '', ...o,
});

describe('parseAmount', () => {
  it.each([
    ['1 284,50', 1284.5],
    ['1284.5', 1284.5],
    ['1.284', 1284],
    ['12.500', 12500],
    ['1.284.000', 1284000],
    ['12.5', 12.5],
    ['1 284 Kč', 1284],
    ['1 284 000 CZK', 1284000],
    ['12,5', 12.5],
  ])('parses %j', (input, out) => expect(parseAmount(input)).toBe(out));
  it.each(['', 'abc', '0', '-5', 'Kč', 'Infinity'])('rejects %j', (input) =>
    expect(parseAmount(input)).toBeNull());
});

describe('parseNumber', () => {
  it.each([
    ['1,5', 1.5],
    ['0', 0],
    ['-2,5', -2.5],
    ['\u22123', -3],
    ['1 284,5', 1284.5],
    ['12,5 %', 12.5],
    ['7 Kč', 7],
    ['3.', 3],
  ])('parses %j', (input, out) => expect(parseNumber(input)).toBe(out));
  it.each(['', 'abc', '-', '1,2,3', 'Infinity', '%'])('rejects %j', (input) =>
    expect(parseNumber(input)).toBeNull());
});

describe('groupByDay', () => {
  it('sums signed totals per day, date desc, items id desc', () => {
    const g = groupByDay([
      tx({ id: 1, date: '2026-01-01', amount: 100 }),
      tx({ id: 2, date: '2026-01-02', kind: 'income', amount: 500 }),
      tx({ id: 3, date: '2026-01-02', kind: 'investment', amount: 50 }),
      tx({ id: 4, date: '2026-01-02', amount: 30 }),
    ]);
    expect(g.map((d) => d.date)).toEqual(['2026-01-02', '2026-01-01']);
    expect(g[0]?.total).toBe(420);
    expect(g[0]?.items.map((t) => t.id)).toEqual([4, 3, 2]);
    expect(g[1]?.total).toBe(-100);
  });
});

describe('investment amounts', () => {
  it('allow negatives (sales) only for investments', () => {
    const inv = tx({ kind: 'investment', categoryId: null });
    expect(withField(inv, 'amount', '-63 661')).toMatchObject({ ok: true, tx: { amount: -63661 } });
    expect(withField(inv, 'amount', '− 1 284,50')).toMatchObject({ ok: true, tx: { amount: -1284.5 } });
    expect(withField(inv, 'amount', '7 700')).toMatchObject({ ok: true, tx: { amount: 7700 } });
    expect(withField(inv, 'amount', '-0')).toEqual({ ok: false, error: 'Neplatná částka.' });
    expect(withField(tx({}), 'amount', '-500')).toEqual({ ok: false, error: 'Neplatná částka.' });
  });
});

describe('withField', () => {
  it('validates date', () => {
    expect(withField(tx({}), 'date', '2026-02-03')).toMatchObject({ ok: true });
    expect(withField(tx({}), 'date', '3.2.2026')).toEqual({ ok: false, error: 'Neplatné datum.' });
    for (const bad of ['2026-02-30', '2026-02-31', '2026-13-01'])
      expect(withField(tx({}), 'date', bad)).toEqual({ ok: false, error: 'Neplatné datum.' });
    for (const good of ['2026-02-28', '2028-02-29'])
      expect(withField(tx({}), 'date', good)).toMatchObject({ ok: true, tx: { date: good } });
  });
  it('validates amount', () => {
    const r = withField(tx({}), 'amount', '1 284,50');
    expect(r).toMatchObject({ ok: true, tx: { amount: 1284.5 } });
    expect(withField(tx({}), 'amount', 'x')).toEqual({ ok: false, error: 'Neplatná částka.' });
  });
  it('empty categoryId becomes null', () => {
    expect(withField(tx({}), 'categoryId', '')).toMatchObject({ ok: true, tx: { categoryId: null } });
  });
  it('trims text fields and does not mutate', () => {
    const t = tx({});
    const r = withField(t, 'note', '  hi  ');
    expect(r).toMatchObject({ ok: true, tx: { note: 'hi' } });
    expect(t.note).toBe('');
  });
});

describe('dayIndex', () => {
  // days newest first, like the list
  const days = ['2026-03-20', '2026-03-15', '2026-03-02'];
  it('finds the picked day', () => {
    expect(dayIndex(days, '2026-03-15')).toBe(1);
  });
  it('a day without transactions → the next older day', () => {
    expect(dayIndex(days, '2026-03-10')).toBe(2);
  });
  it('older than every day → the oldest one', () => {
    expect(dayIndex(days, '2026-03-01')).toBe(2);
  });
  it('no days → -1', () => {
    expect(dayIndex([], '2026-03-01')).toBe(-1);
  });
});
