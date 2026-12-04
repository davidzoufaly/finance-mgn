import { describe, expect, it } from 'vitest';
import type { Transaction } from '../../shared/types.ts';
import { yearHeat } from './heatmap';

const tx = (id: number, kind: Transaction['kind'], amount: number, date: string): Transaction => ({
  id, kind, categoryId: 'A', amount, date, bank: '', description: '', note: '',
});

const cellOf = (h: ReturnType<typeof yearHeat>, d: string) => h.weeks.flat().find((c) => c?.date === d)!;

describe('yearHeat', () => {
  const txs = [
    tx(1, 'expense', 100, '2026-01-01'),
    tx(2, 'expense', 50, '2026-01-01'),
    tx(3, 'expense', 1000, '2026-03-15'),
    tx(4, 'expense', 10, '2026-12-31'),
    tx(5, 'income', 5000, '2026-01-01'),
    tx(6, 'expense', 999, '2025-12-31'),
  ];
  const h = yearHeat(txs, 2026, 'expense');

  it('lays the year out in Monday-first weeks (1.1.2026 is a Thursday)', () => {
    expect(h.weeks[0]!.slice(0, 3)).toEqual([null, null, null]);
    expect(h.weeks[0]![3]!.date).toBe('2026-01-01');
    expect(h.weeks.flat().filter(Boolean)).toHaveLength(365);
    expect(h.weeks.every((w) => w.length === 7)).toBe(true);
    expect(h.weeks.at(-1)!.some((c) => c?.date === '2026-12-31')).toBe(true);
  });

  it('sums a day of one kind only and counts its transactions', () => {
    const jan1 = h.weeks.flat().find((c) => c?.date === '2026-01-01')!;
    expect(jan1.total).toBe(150);
    expect(jan1.count).toBe(2);
    expect(h.weeks.flat().find((c) => c?.date === '2026-01-02')!.level).toBe(0);
  });

  it('ranks days by quartile: the biggest day is level 4, the smallest non-empty is level 1', () => {
    expect(cellOf(h, '2026-03-15').level).toBe(4);
    expect(cellOf(h, '2026-12-31').level).toBe(1);
  });

  it('totals months', () => {
    expect(h.months.map((m) => m.total)).toEqual([150, 0, 1000, 0, 0, 0, 0, 0, 0, 0, 0, 10]);
    expect(h.months[1]!.level).toBe(0);
    expect(yearHeat(txs, 2026, 'income').months[0]!.total).toBe(5000);
  });
});

describe('yearHeat for investments', () => {
  it('sums investment days only', () => {
    const h = yearHeat([tx(1, 'investment', 2000, '2026-02-02'), tx(2, 'expense', 50, '2026-02-02')], 2026, 'investment');
    expect(cellOf(h, '2026-02-02')).toMatchObject({ total: 2000, count: 1 });
    expect(h.months[1]!.total).toBe(2000);
  });
});
