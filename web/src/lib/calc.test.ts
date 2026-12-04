import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type FinanceState, type Snapshot } from '../../shared/types.ts';
import { accountMonthly, allocationItems, openForQuarter, waterfall, planChange, assetGroups, assetSummary, avgDaysPerMillion, budget, millionGaps, millionMilestones, closedMonths, dateDiff, growth, overview, planVsReality, snapshotPeriod, snapshotTotals, yearEndSnapshot } from './calc';
import type { PRRow } from './calc';
import type { Plan } from '../../shared/types.ts';

const snap = (id: number, date: string, assets: number, property = 0): Snapshot => ({
  id,
  date,
  label: '',
  items: [
    { section: 'asset', name: 'Broker', type: 'akcie', value: assets * 0.6 },
    { section: 'asset', name: 'Flat', type: 'nemovitost', value: assets * 0.4 },
    { section: 'property', name: 'Car', type: 'movitý', value: property },
  ],
});

const state: FinanceState = {
  year: 2026,
  years: [2026],
  categories: [
    { id: 'A', kind: 'expense', parentId: null, name: 'Travel', sort: 0 },
    { id: 'A1', kind: 'expense', parentId: 'A', name: 'Bali', sort: 1 },
    { id: 'A2', kind: 'expense', parentId: 'A', name: 'Fest', sort: 2 },
    { id: 'H', kind: 'expense', parentId: null, name: 'Land', sort: 3 },
    { id: 'H1', kind: 'expense', parentId: 'H', name: 'Fees', sort: 4 },
    { id: 'INC_1', kind: 'income', parentId: null, name: 'Salary', sort: 0 },
  ],
  plans: [
    { year: 2026, categoryId: 'A1', realistic: 120, negative: 140, positive: 100 },
    { year: 2026, categoryId: 'A2', realistic: 12, negative: 12, positive: 12 },
    { year: 2026, categoryId: 'H1', realistic: 24, negative: 24, positive: 24 },
    { year: 2026, categoryId: 'INC_1', realistic: 1200, negative: 1200, positive: 1200 },
  ],
  transactions: [
    { id: 1, kind: 'expense', categoryId: 'A1', amount: 30_000, date: '2026-01-10', bank: '', description: '', note: '' },
    { id: 2, kind: 'expense', categoryId: 'A2', amount: 6_000, date: '2026-04-02', bank: '', description: '', note: '' },
    { id: 3, kind: 'income', categoryId: 'INC_1', amount: 100_000, date: '2026-01-10', bank: '', description: '', note: '' },
    { id: 4, kind: 'income', categoryId: 'INC_1', amount: 100_000, date: '2026-04-10', bank: '', description: '', note: '' },
    { id: 5, kind: 'investment', categoryId: null, amount: 9_000, date: '2026-02-20', bank: '', description: '', note: '' },
  ],
  snapshots: [snap(1, '2025-10-01', 900), snap(2, '2026-01-01', 1000, 50), snap(3, '2026-04-06', 1100, 50), snap(4, '2026-07-01', 1150, 40)],
  settings: DEFAULT_SETTINGS,
};

// 15 July 2026: 6 closed months, Q3 in progress with 0 closed months
const july = new Date(2026, 6, 15);
// 20 May 2026: 4 closed months, Q2 with 1 closed month
const may = new Date(2026, 4, 20);

describe('time', () => {
  it('counts closed months like the sheet', () => {
    expect(closedMonths(2026, july)).toBe(6);
    expect(closedMonths(2025, july)).toBe(12);
    expect(closedMonths(2027, july)).toBe(0);
  });
  it('maps snapshots to the quarter they close', () => {
    expect(snapshotPeriod({ date: '2026-01-01' })).toEqual({ year: 2025, quarter: 4 });
    expect(snapshotPeriod({ date: '2026-04-06' })).toEqual({ year: 2026, quarter: 1 });
    expect(snapshotPeriod({ date: '2026-07-01' })).toEqual({ year: 2026, quarter: 2 });
  });
  it('diffs dates like DATEDIF', () => {
    expect(dateDiff(new Date(2026, 11, 3), new Date(2030, 2, 1))).toEqual({ years: 3, months: 2, days: 26 });
  });
});

describe('plan vs reality', () => {
  const t = planVsReality(state, 'expense', july);
  it('rolls children into parents', () => {
    const a = t.rows.find((r) => r.category.id === 'A');
    expect(a?.plan.realistic).toBe(132);
    expect(a?.quarters).toEqual([30, 6, 0, 0]);
    expect(a?.ytd).toBe(36);
  });
  it('computes p/r per quarter and YTD', () => {
    const a1 = t.rows.find((r) => r.category.id === 'A1');
    expect(a1?.quarterPR[0]).toBeCloseTo(1); // 30 / (120/4)
    expect(a1?.ytdPR).toBeCloseTo(0.5); // 30 / (120/12*6)
  });
  it('totals top level rows', () => {
    expect(t.total.plan.realistic).toBe(156);
    expect(t.total.ytd).toBe(36);
  });
});

describe('snapshots & growth', () => {
  it('splits liquidity and property', () => {
    const s = snapshotTotals(state.snapshots[3]);
    expect(s.assets).toBeCloseTo(1150);
    expect(s.liquid).toBeCloseTo(690);
    expect(s.netWorth).toBeCloseTo(1190);
  });
  it('measures growth from the start-of-year snapshot', () => {
    const g = growth(state.snapshots, 2026, DEFAULT_SETTINGS);
    expect(g.start).toBeCloseTo(1000);
    expect(g.plan).toBeCloseTo(250);
    expect(g.ytd).toBeCloseTo(150);
    expect(g.quarters.slice(0, 2).map((x) => Math.round(x))).toEqual([100, 50]);
    expect(g.quartersDone).toBe(2);
    expect(g.ytdVsPlanYtd).toBeCloseTo(150 / 125);
    expect(g.overPlanYtd).toBeCloseTo(150 - 125);
  });
});

describe('budget', () => {
  it('follows the budgeting tab formulas', () => {
    const exp = planVsReality(state, 'expense', july);
    const inc = planVsReality(state, 'income', july);
    const b = budget(exp, inc, state.snapshots, 2026, DEFAULT_SETTINGS, july);
    expect(b.totalIncomeM).toBe(100);
    expect(b.totalExpenseM).toBe(13);
    expect(b.landM).toBe(2);
    expect(b.saveGoalWithLand).toBeCloseTo((100 * 0.5 - 2) / 100);
    expect(b.cutExpensesBy).toBeCloseTo(100 * 0.5 - (87 + 2));
    expect(b.yearlyGrowthGoal).toBeCloseTo(250);
  });
});

describe('allocation', () => {
  it('turns the old fixed split into a list; cash is kept, the rest invested', () => {
    const items = allocationItems(DEFAULT_SETTINGS);
    expect(items.map((i) => i.label)).toEqual(['Ponechat v cash', 'Bitcoin', 'Zlato', 'ETF a BRK', 'Stock picking']);
    expect(items.map((i) => i.invest)).toEqual([false, true, true, true, true]);
    expect(items[0]!.pct).toBe(0.5);
  });
  it('budget uses a custom list: names, shares and only invested items in the yearly plan', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      allocations: [
        { id: 'a', label: 'Rezerva', pct: 0.4, invest: false },
        { id: 'b', label: 'ETF', pct: 0.6, invest: true },
      ],
    };
    const b = budget(planVsReality(state, 'expense', july), planVsReality(state, 'income', july), state.snapshots, 2026, settings, july);
    expect(b.allocation.map((a) => a.label)).toEqual(['Rezerva', 'ETF']);
    expect(b.allocation[1]!.value).toBeCloseTo(b.freeMonthly * 0.6);
    expect(b.investPlan).toBeCloseTo(b.freeMonthly * 0.6 * 12);
  });
});

const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 864e5;

describe('million milestones', () => {
  // net worth (assets + property): 900 → 1050 → 1150 → 1190 (thousands) in the fixture
  const big = [snap(1, '2020-01-01', 400), snap(2, '2020-07-01', 1400), snap(3, '2021-01-01', 1800), snap(4, '2022-01-01', 3200)];
  it('dates each crossed million, interpolated between snapshots', () => {
    const ms = millionMilestones(big);
    expect(ms.map((m) => m.million)).toEqual([1, 2, 3]);
    // 1 mil.: 60 % of the way from 1.1. to 1.7.2020 (182 days) → 109 days after 1.1.
    expect(ms[0]!.date).toBe('2020-04-19');
    // 2 and 3 mil. both fall between 1.1.2021 (1800) and 1.1.2022 (3200)
    expect(ms[1]!.date < ms[2]!.date).toBe(true);
    expect(ms[2]!.date < '2022-01-01').toBe(true);
  });
  it('averages the time between consecutive millions', () => {
    const ms = millionMilestones(big);
    expect(avgDaysPerMillion(ms)).toBeCloseTo(daysBetween(ms[0]!.date, ms[2]!.date) / 2, 0);
    expect(avgDaysPerMillion(ms.slice(0, 1))).toBeNaN();
  });
  it('lists how long each million took (from the previous one)', () => {
    const ms = [
      { million: 1, date: '2020-01-01' },
      { million: 2, date: '2020-03-01' },
      { million: 3, date: '2021-03-01' },
    ];
    expect(millionGaps(ms)).toEqual([
      { million: 2, from: '2020-01-01', to: '2020-03-01', days: 60 },
      { million: 3, from: '2020-03-01', to: '2021-03-01', days: 365 },
    ]);
    expect(millionGaps(ms.slice(0, 1))).toEqual([]);
  });
  it('ignores a million already reached at the first snapshot (its date is unknown)', () => {
    expect(millionMilestones([snap(1, '2020-01-01', 1500), snap(2, '2021-01-01', 2500)]).map((m) => m.million)).toEqual([2]);
  });
  it('uses the first crossing when net worth dips and comes back', () => {
    const ms = millionMilestones([snap(1, '2020-01-01', 900), snap(2, '2020-04-01', 1100), snap(3, '2020-07-01', 950), snap(4, '2020-10-01', 1200)]);
    expect(ms).toHaveLength(1);
    expect(ms[0]!.date < '2020-04-01').toBe(true);
  });
});

describe('asset groups (progress tab blocks)', () => {
  const s: Snapshot = {
    id: 9,
    date: '2026-10-01',
    label: '',
    items: [
      { section: 'asset', name: 'Broker', type: 'akcie', value: 600 },
      { section: 'asset', name: 'Flat', type: 'nemovitost', value: 300 },
      { section: 'asset', name: 'Cash', type: 'cash', value: 100 },
      { section: 'asset', name: 'Loan', type: 'závazkové vztahy', value: -20 },
      { section: 'asset', name: 'Deposit', type: 'závazkové vztahy', value: 50 },
      { section: 'property', name: 'Car', type: 'movitý', value: 99 },
    ],
  };
  it('splits assets into liquid / real estate / claims, keeping item order, with subtotals', () => {
    const g = assetGroups(s);
    expect(g.map((x) => x.label)).toEqual(['Vysoká likvidita', 'Nemovitosti', 'Pohledávky a dluhy']);
    expect(g[0]!.items.map((i) => i.name)).toEqual(['Broker', 'Cash']);
    expect(g.map((x) => x.total)).toEqual([700, 300, 30]);
  });
  it('summarises like the sheet: without claims, quarterly, Y/Y and year-to-date', () => {
    const snaps = [snap(1, '2025-10-01', 800), snap(2, '2026-01-01', 900), snap(3, '2026-07-01', 950), s];
    const m = assetSummary(s, snaps);
    expect(m.total).toBe(1030);
    expect(m.withoutClaims).toBe(1000);
    expect(m.quarter).toBe(80);
    expect(m.quarterPct).toBeCloseTo(80 / 950);
    expect(m.yoyPct).toBeCloseTo(1030 / 800 - 1);
    expect(m.ytd).toBe(130);
    expect(m.ytdPct).toBeCloseTo(1030 / 900 - 1);
  });
});

describe('year-end snapshot', () => {
  it('picks the snapshot closing the year (1.1. closes Q4 of the year before)', () => {
    expect(yearEndSnapshot(state.snapshots, 2025)?.id).toBe(2);
    expect(yearEndSnapshot(state.snapshots, 2026)?.id).toBe(4);
    expect(yearEndSnapshot(state.snapshots, 2024)).toBeUndefined();
  });
  it('overview shows net worth at the end of the selected year', () => {
    expect(overview({ ...state, year: 2025 }, may).netWorth.netWorth).toBeCloseTo(1050);
    expect(overview(state, may).netWorth.netWorth).toBeCloseTo(1190);
  });
});

describe('overview', () => {
  it('computes savings and QTD ratios mid-quarter', () => {
    const o = overview(state, may);
    expect(o.expenses.ytd).toBe(36);
    expect(o.incomes.ytd).toBe(200);
    expect(o.savings.savedYtd).toBe(164);
    expect(o.savings.spentRatioQtd).toBeCloseTo(6 / 100);
    expect(o.investments.ytd).toBe(9);
    expect(o.budget.topOverYtdRel?.row.category.id).toBe('A2'); // 6 / (12/12*4) = 150 %
  });
  it('returns NaN for QTD on the first month of a quarter', () => {
    expect(Number.isNaN(overview(state, july).savings.spentRatioQtd)).toBe(true);
  });
});

const prRow = (id: string, monthlyPlan: number, isParent = false) =>
  ({ category: { id }, isParent, monthlyPlan }) as unknown as PRRow;

describe('accountMonthly', () => {
  it('sums monthlyPlan of marked leaf rows', () => {
    expect(accountMonthly([prRow('A1', 32.3), prRow('A2', 8), prRow('C1', 2.1)], ['A1', 'A2'])).toBeCloseTo(40.3);
  });
  it('skips parent rows and unknown ids', () => {
    expect(accountMonthly([prRow('A', 40.3, true), prRow('A1', 32.3)], ['A', 'A1', 'ZZ'])).toBeCloseTo(32.3);
  });
  it('is 0 with no marks', () => {
    expect(accountMonthly([prRow('A1', 32.3)], [])).toBe(0);
  });
});

const plan = { realistic: 1114.5, negative: 1300, positive: 938 } as Plan;

describe('planChange', () => {
  it('change = current − original, spread = negative − positive', () => {
    const r = planChange(plan, 1050);
    expect(r.initial).toBe(1050);
    expect(r.change).toBeCloseTo(64.5);
    expect(r.spread).toBeCloseTo(362);
  });
  it('no original → only the spread', () => {
    expect(planChange(plan, undefined)).toEqual({ spread: 362 });
  });
  it('original of 0 still counts as saved', () => {
    expect(planChange(plan, 0).change).toBeCloseTo(1114.5);
  });
});

describe('openForQuarter', () => {
  it('a hidden quarter opens alone', () => {
    expect([...openForQuarter(new Set([2, 3]), 0)]).toEqual([0]);
  });
  it('an open quarter leaves the table as it is', () => {
    const open = new Set([2, 3]);
    expect(openForQuarter(open, 3)).toBe(open);
  });
  it('no quarter picked leaves the table as it is', () => {
    const open = new Set([2]);
    expect(openForQuarter(open, undefined)).toBe(open);
  });
});

describe('waterfall', () => {
  it('biggest first, each step starts where the previous ended', () => {
    const w = waterfall([
      { type: 'cash', value: 2 },
      { type: 'akcie', value: 5 },
      { type: 'zlato', value: 0 },
      { type: 'krypto', value: 3 },
    ]);
    expect(w.total).toBe(10);
    expect(w.steps).toEqual([
      { type: 'akcie', value: 5, start: 0 },
      { type: 'krypto', value: 3, start: 5 },
      { type: 'cash', value: 2, start: 8 },
    ]);
  });
});
