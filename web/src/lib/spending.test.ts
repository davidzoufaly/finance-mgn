import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type FinanceState, type Transaction } from '../../shared/types.ts';
import { closedMonths, planVsReality } from './calc';
import { monthInPeriod, spendingFor, uncategorized } from './spending';

const tx = (id: number, kind: Transaction['kind'], categoryId: string | null, amount: number, date: string): Transaction => ({
  id,
  kind,
  categoryId,
  amount,
  date,
  bank: '',
  description: '',
  note: '',
});

const base: FinanceState = {
  year: 2026,
  years: [2026],
  categories: [
    { id: 'A', kind: 'expense', parentId: null, name: 'Travel', sort: 0 },
    { id: 'A1', kind: 'expense', parentId: 'A', name: 'Bali', sort: 1 },
    { id: 'A2', kind: 'expense', parentId: 'A', name: 'Fest', sort: 2 },
    { id: 'B', kind: 'expense', parentId: null, name: 'Food', sort: 3 },
  ],
  plans: [
    { year: 2026, categoryId: 'A1', realistic: 120, negative: 120, positive: 120 },
    { year: 2026, categoryId: 'A2', realistic: 60, negative: 60, positive: 60 },
    { year: 2026, categoryId: 'B', realistic: 240, negative: 240, positive: 240 },
  ],
  transactions: [
    tx(1, 'expense', 'A1', 10_000, '2026-01-05'),
    tx(2, 'expense', 'A2', 4_000, '2026-01-15'),
    tx(3, 'expense', 'A', 2_000, '2026-01-20'), // booked directly on the parent
    tx(4, 'expense', 'B', 20_000, '2026-03-02'),
    tx(5, 'expense', null, 7_000, '2026-03-09'), // uncategorized
    tx(6, 'income', null, 5_000, '2026-03-10'),
    tx(7, 'investment', null, 99_000, '2026-01-02'),
  ],
  snapshots: [],
  settings: DEFAULT_SETTINGS,
};

// 15 April 2026: 3 closed months (Jan-Mar)
const today = new Date(2026, 3, 15);
const closed = closedMonths(2026, today);
const table = planVsReality(base, 'expense', today);

const line = (lines: ReturnType<typeof spendingFor>['lines'], id: string) => lines.find((l) => l.id === id);

describe('spendingFor', () => {
  it('year total equals planVsReality total.ytd * 1000', () => {
    expect(spendingFor(table, { kind: 'year' }, closed).total).toBeCloseTo(table.total.ytd * 1000);
  });

  it('month total equals planVsReality total.months[m-1] * 1000', () => {
    expect(spendingFor(table, { kind: 'month', month: 1 }, closed).total).toBeCloseTo(table.total.months[0]! * 1000);
    expect(spendingFor(table, { kind: 'month', month: 3 }, closed).total).toBeCloseTo(table.total.months[2]! * 1000);
  });

  it('month plan is realistic/12 in CZK', () => {
    const s = spendingFor(table, { kind: 'month', month: 3 }, closed);
    expect(line(s.lines, 'B')?.plan).toBeCloseTo(20_000);
    expect(line(s.lines, 'B')?.ratio).toBeCloseTo(1);
  });

  it('year plan uses closed months', () => {
    const s = spendingFor(table, { kind: 'year' }, closed);
    expect(line(s.lines, 'B')?.plan).toBeCloseTo(60_000);
    expect(line(s.lines, 'B')?.amount).toBeCloseTo(20_000);
  });

  it('parent with direct money has a (přímo) child and children sum to parent', () => {
    const s = spendingFor(table, { kind: 'month', month: 1 }, closed);
    const a = line(s.lines, 'A')!;
    expect(a.amount).toBeCloseTo(16_000);
    const direct = a.children.find((c) => c.id === 'A:direct')!;
    expect(direct.name).toBe('(přímo)');
    expect(direct.amount).toBeCloseTo(2_000);
    expect(direct.plan).toBe(0);
    expect(direct.ratio).toBeNaN();
    expect(direct.parentId).toBe('A');
    expect(a.children.reduce((acc, c) => acc + c.amount, 0)).toBeCloseTo(a.amount);
    expect(a.children.map((c) => c.id)).toEqual(['A1', 'A2', 'A:direct']);
  });

  it('adds no (přímo) child when nothing is booked on the parent', () => {
    const s = spendingFor(table, { kind: 'month', month: 3 }, closed);
    expect(line(s.lines, 'A')?.children.some((c) => c.id === 'A:direct')).toBe(false);
  });

  it('sorts by amount desc with zero-amount lines last and computes share', () => {
    const s = spendingFor(table, { kind: 'month', month: 3 }, closed);
    expect(s.lines.map((l) => l.id)).toEqual(['B', 'A']);
    expect(line(s.lines, 'B')?.share).toBeCloseTo(1);
    const y = spendingFor(table, { kind: 'year' }, closed);
    expect(y.lines.reduce((acc, l) => acc + l.share, 0)).toBeCloseTo(1);
  });

  it('compares a month against the average of closed months', () => {
    // months: Jan 16k, Feb 0, Mar 20k -> avg 12k; Mar 20k -> +66.7 %
    const s = spendingFor(table, { kind: 'month', month: 3 }, closed);
    expect(s.compare).toBeCloseTo(20_000 / 12_000 - 1);
    expect(s.compareLabel).toBe('vs. průměr měsíce');
  });

  it('compares the year against plan YTD', () => {
    const s = spendingFor(table, { kind: 'year' }, closed);
    expect(s.compare).toBeCloseTo(table.total.ytdPR - 1);
    expect(s.compareLabel).toBe('vs. plán YTD');
  });

  it('exposes 12 monthly totals in CZK', () => {
    const s = spendingFor(table, { kind: 'year' }, closed);
    expect(s.months).toHaveLength(12);
    expect(s.months[0]).toBeCloseTo(16_000);
    expect(s.months[2]).toBeCloseTo(20_000);
  });

  it('empty state gives total 0 and compare NaN, never Infinity', () => {
    const empty = planVsReality({ ...base, transactions: [], plans: [] }, 'expense', today);
    for (const period of [{ kind: 'month', month: 2 }, { kind: 'year' }] as const) {
      const s = spendingFor(empty, period, closed);
      expect(s.total).toBe(0);
      expect(s.compare).toBeNaN();
      for (const l of s.lines) {
        expect(Number.isFinite(l.share)).toBe(true);
        expect(Number.isNaN(l.ratio) || Number.isFinite(l.ratio)).toBe(true);
      }
    }
  });

  it('future month gives 0 total and NaN compare', () => {
    const s = spendingFor(table, { kind: 'month', month: 8 }, closed);
    expect(s.total).toBe(0);
    expect(s.compare).toBeNaN();
  });

  it('adds no (přímo) child for float residue from fractional thousands', () => {
    const frac = planVsReality(
      {
        ...base,
        transactions: [
          tx(1, 'expense', 'A1', 123.4, '2026-01-05'),
          tx(2, 'expense', 'A2', 234.5, '2026-01-06'),
          tx(3, 'expense', 'A1', 0.1, '2026-01-07'),
        ],
      },
      'expense',
      today,
    );
    for (const period of [{ kind: 'month', month: 1 }, { kind: 'year' }] as const) {
      const a = line(spendingFor(frac, period, closed).lines, 'A')!;
      expect(a.children.some((c) => c.id === 'A:direct')).toBe(false);
    }
  });

  it('month compare boundary: closed + 1 is finite, closed + 2 is NaN', () => {
    expect(Number.isFinite(spendingFor(table, { kind: 'month', month: 4 }, closed).compare)).toBe(true);
    expect(spendingFor(table, { kind: 'month', month: 5 }, closed).compare).toBeNaN();
  });

  it('compare is NaN when no month is closed', () => {
    const early = planVsReality(base, 'expense', new Date(2026, 0, 10));
    expect(spendingFor(early, { kind: 'month', month: 1 }, 0).compare).toBeNaN();
  });

  it('never counts investments or income', () => {
    const s = spendingFor(table, { kind: 'year' }, closed);
    expect(s.total).toBeCloseTo(36_000);
  });
});

describe('quarter period', () => {
  const q1 = spendingFor(table, { kind: 'quarter', quarter: 1 }, closed);

  it('total equals planVsReality quarter total', () => {
    expect(q1.total).toBeCloseTo(36_000);
    expect(q1.total).toBeCloseTo(table.total.quarters[0]! * 1000);
  });

  it('plan is a quarter of the year plan', () => {
    expect(line(q1.lines, 'B')!.plan).toBeCloseTo(60_000);
  });

  it('compares against the quarter plan, like the sheet', () => {
    expect(q1.compare).toBeCloseTo(36_000 / 105_000 - 1);
    expect(q1.compareLabel).toBe('vs. plán čtvrtletí');
  });

  it('a quarter not yet started has nothing to compare', () => {
    expect(spendingFor(table, { kind: 'quarter', quarter: 2 }, closed).compare).toBeNaN();
  });

  it('uncategorized and monthInPeriod respect the quarter', () => {
    expect(uncategorized(base.transactions, 'expense', { kind: 'quarter', quarter: 1 }).map((t) => t.id)).toEqual([5]);
    expect(uncategorized(base.transactions, 'expense', { kind: 'quarter', quarter: 2 })).toEqual([]);
    expect([1, 3, 4, 12].map((m) => monthInPeriod(m, { kind: 'quarter', quarter: 1 }))).toEqual([true, true, false, false]);
  });
});

describe('uncategorized', () => {
  it('returns only kind-matching, category-less txs in the period', () => {
    expect(uncategorized(base.transactions, 'expense', { kind: 'year' }).map((t) => t.id)).toEqual([5]);
    expect(uncategorized(base.transactions, 'income', { kind: 'year' }).map((t) => t.id)).toEqual([6]);
    expect(uncategorized(base.transactions, 'expense', { kind: 'month', month: 3 }).map((t) => t.id)).toEqual([5]);
    expect(uncategorized(base.transactions, 'expense', { kind: 'month', month: 1 })).toEqual([]);
  });

  it('ignores investments', () => {
    const all = uncategorized(base.transactions, 'expense', { kind: 'year' });
    expect(all.some((t) => t.kind === 'investment')).toBe(false);
  });
});
