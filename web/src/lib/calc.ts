/**
 * All the spreadsheet math, as pure functions. Units follow the sheet: thousands of CZK ("k").
 * `NaN` plays the role of the sheet's #N/A (render it as "—").
 */
import type { AllocationItem, Category, FinanceState, Plan, Settings, Snapshot, SnapshotItem, Transaction } from '../../shared/types.ts';

export const MONTHS = [
  'Leden',
  'Únor',
  'Březen',
  'Duben',
  'Květen',
  'Červen',
  'Červenec',
  'Srpen',
  'Září',
  'Říjen',
  'Listopad',
  'Prosinec',
] as const;

export const MONTHS_SHORT = ['Led', 'Úno', 'Bře', 'Dub', 'Kvě', 'Čvn', 'Čvc', 'Srp', 'Zář', 'Říj', 'Lis', 'Pro'] as const;

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const div = (a: number, b: number) => (b === 0 || !Number.isFinite(b) ? Number.NaN : a / b);
const zeros = () => Array.from({ length: 12 }, () => 0);

// ---------- time ----------

/** Months of `year` that are fully over at `today` (the sheet's `finalMonth`). */
export const closedMonths = (year: number, today: Date): number => {
  if (year < today.getFullYear()) return 12;
  if (year > today.getFullYear()) return 0;
  return today.getMonth();
};

/** 1..4 quarter we are in (for the selected year), or NaN when the year is over / not started. */
export const currentQuarter = (year: number, today: Date): number =>
  year === today.getFullYear() ? Math.floor(today.getMonth() / 3) + 1 : Number.NaN;

/** Closed months inside the current quarter (0 on the first month of a quarter). */
export const closedInQuarter = (year: number, today: Date): number =>
  year === today.getFullYear() ? today.getMonth() % 3 : Number.NaN;

const monthOf = (iso: string) => Number(iso.slice(5, 7)) - 1;

// ---------- plan vs reality ----------

export interface PRRow {
  category: Category;
  isParent: boolean;
  plan: Plan;
  /** 12 monthly actuals, k */
  months: number[];
  quarters: number[];
  /** actual / (plan/4) per quarter */
  quarterPR: number[];
  ytd: number;
  /** ytd / (plan/12 * closed months) */
  ytdPR: number;
  /** plan / 12 */
  monthlyPlan: number;
}

/** Monthly plan to send to the bills account: sum of `monthlyPlan` of the marked leaf rows (k). */
export function accountMonthly(rows: readonly PRRow[], ids: readonly string[]): number {
  return rows.reduce((acc, r) => (!r.isParent && ids.includes(r.category.id) ? acc + r.monthlyPlan : acc), 0);
}

/** Headline numbers for the plan: the saved original, current − original, and negative − positive (all k). */
export function planChange(plan: Plan, initial: number | undefined): { initial?: number; change?: number; spread: number } {
  const spread = plan.negative - plan.positive;
  return initial === undefined ? { spread } : { initial, change: plan.realistic - initial, spread };
}

/** Quarters open in the plan table after picking quarter `q` (0-based): a hidden one opens alone, else unchanged. */
export function openForQuarter(open: Set<number>, q: number | undefined): Set<number> {
  return q === undefined || open.has(q) ? open : new Set([q]);
}

export interface PRTable {
  rows: PRRow[];
  total: PRRow;
}

const buildRow = (category: Category, isParent: boolean, plan: Plan, months: number[], closed: number): PRRow => {
  const quarters = [0, 1, 2, 3].map((q) => sum(months.slice(q * 3, q * 3 + 3)));
  const ytd = sum(quarters);
  return {
    category,
    isParent,
    plan,
    months,
    quarters,
    quarterPR: quarters.map((q) => div(q, plan.realistic / 4)),
    ytd,
    ytdPR: div(ytd, (plan.realistic / 12) * closed),
    monthlyPlan: plan.realistic / 12,
  };
};

const addPlans = (year: number, id: string, plans: Plan[]): Plan => ({
  year,
  categoryId: id,
  realistic: sum(plans.map((p) => p.realistic)),
  negative: sum(plans.map((p) => p.negative)),
  positive: sum(plans.map((p) => p.positive)),
});

/** The "exp. p/r" / "inc. p/r" tabs. Parents (A, B, …) get the sum of their children. */
export const planVsReality = (
  state: Pick<FinanceState, 'year' | 'categories' | 'plans' | 'transactions'>,
  kind: 'expense' | 'income',
  today: Date,
): PRTable => {
  const { year } = state;
  const closed = closedMonths(year, today);
  const cats = state.categories.filter((c) => c.kind === kind).toSorted((a, b) => a.sort - b.sort);
  const planOf = (id: string): Plan =>
    state.plans.find((p) => p.categoryId === id) ?? { year, categoryId: id, realistic: 0, negative: 0, positive: 0 };

  const actuals = new Map<string, number[]>();
  for (const t of state.transactions) {
    if (t.kind !== kind || !t.categoryId) continue;
    const m = actuals.get(t.categoryId) ?? zeros();
    m[monthOf(t.date)] = (m[monthOf(t.date)] ?? 0) + t.amount / 1000;
    actuals.set(t.categoryId, m);
  }

  const children = (id: string) => cats.filter((c) => c.parentId === id);
  const rows: PRRow[] = [];
  for (const c of cats.filter((x) => x.parentId === null)) {
    const kids = children(c.id);
    if (kids.length === 0) {
      rows.push(buildRow(c, false, planOf(c.id), actuals.get(c.id) ?? zeros(), closed));
      continue;
    }
    const kidRows = kids.map((k) => buildRow(k, false, planOf(k.id), actuals.get(k.id) ?? zeros(), closed));
    const months = zeros().map((_, i) => sum(kidRows.map((r) => r.months[i] ?? 0)));
    // money booked directly on a parent still counts
    const own = actuals.get(c.id);
    if (own) own.forEach((v, i) => (months[i] = (months[i] ?? 0) + v));
    rows.push(
      buildRow(
        c,
        true,
        addPlans(
          year,
          c.id,
          kidRows.map((r) => r.plan),
        ),
        months,
        closed,
      ),
      ...kidRows,
    );
  }

  const top = rows.filter((r) => r.category.parentId === null);
  const totalMonths = zeros().map((_, i) => sum(top.map((r) => r.months[i] ?? 0)));
  const total = buildRow(
    { id: 'total', kind, parentId: null, name: 'Celkem', sort: 0 },
    true,
    addPlans(
      year,
      'total',
      top.map((r) => r.plan),
    ),
    totalMonths,
    closed,
  );
  return { rows, total };
};

// ---------- snapshots / net worth ----------

export const LOW_LIQUIDITY_TYPES = ['nemovitost', 'závazkové vztahy'];

export interface SnapshotTotals {
  /** "aktiva celkem" */
  assets: number;
  /** "vysoká likvidita" */
  liquid: number;
  /** "dluhy - pohledávky" */
  receivables: number;
  /** "pasiva celkem" – movable property */
  property: number;
  /** "celkem" */
  netWorth: number;
  byType: { type: string; value: number }[];
}

export const snapshotTotals = (s: Snapshot | undefined): SnapshotTotals => {
  const items = s?.items ?? [];
  const assets = items.filter((i) => i.section === 'asset');
  const property = sum(items.filter((i) => i.section === 'property').map((i) => i.value));
  const total = sum(assets.map((i) => i.value));
  const byTypeMap = new Map<string, number>();
  for (const i of assets) byTypeMap.set(i.type || '—', (byTypeMap.get(i.type || '—') ?? 0) + i.value);
  return {
    assets: total,
    liquid: sum(assets.filter((i) => !LOW_LIQUIDITY_TYPES.includes(i.type)).map((i) => i.value)),
    receivables: sum(assets.filter((i) => i.type === 'závazkové vztahy').map((i) => i.value)),
    property,
    netWorth: total + property,
    byType: [...byTypeMap].map(([type, value]) => ({ type, value })).toSorted((a, b) => b.value - a.value),
  };
};

/**
 * Which quarter a snapshot closes. Snapshots are taken shortly after a quarter ends
 * (1.1. closes Q4 of the previous year), so look ~46 days back.
 */
export const snapshotPeriod = (s: Pick<Snapshot, 'date'>): { year: number; quarter: number } => {
  const d = new Date(`${s.date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 46);
  return { year: d.getUTCFullYear(), quarter: Math.floor(d.getUTCMonth() / 3) + 1 };
};

const sortedSnapshots = (snaps: Snapshot[]) => snaps.toSorted((a, b) => a.date.localeCompare(b.date));

/** Latest snapshot closing each (year, quarter). */
export const quarterSnapshot = (snaps: Snapshot[], year: number, quarter: number): Snapshot | undefined =>
  sortedSnapshots(snaps)
    .filter((s) => {
      const p = snapshotPeriod(s);
      return p.year === year && p.quarter === quarter;
    })
    .at(-1);

export interface AssetGroup {
  key: 'liquid' | 'realEstate' | 'claims';
  label: string;
  items: SnapshotItem[];
  total: number;
}

/** The progress tab's blocks: high liquidity (rows 2–19), real estate, claims & debts ("dluhy - pohledávky"). */
export const assetGroups = (s: Snapshot | undefined): AssetGroup[] => {
  const assets = (s?.items ?? []).filter((i) => i.section === 'asset');
  const group = (key: AssetGroup['key'], label: string, pick: (i: SnapshotItem) => boolean): AssetGroup => {
    const items = assets.filter(pick);
    return { key, label, items, total: sum(items.map((i) => i.value)) };
  };
  return [
    group('liquid', 'Vysoká likvidita', (i) => !LOW_LIQUIDITY_TYPES.includes(i.type)),
    group('realEstate', 'Nemovitosti', (i) => i.type === 'nemovitost'),
    group('claims', 'Pohledávky a dluhy', (i) => i.type === 'závazkové vztahy'),
  ];
};

/** The summary rows under the progress tab's asset block (E35–E43). */
export const assetSummary = (s: Snapshot | undefined, snaps: Snapshot[]) => {
  const total = snapshotTotals(s).assets;
  const sorted = sortedSnapshots(snaps);
  const prev = s ? sorted.filter((x) => x.date < s.date).at(-1) : undefined;
  const p = s ? snapshotPeriod(s) : undefined;
  const yearAgo = p ? quarterSnapshot(snaps, p.year - 1, p.quarter) : undefined;
  const yearStart = p ? quarterSnapshot(snaps, p.year - 1, 4) : undefined;
  const prevA = prev ? snapshotTotals(prev).assets : Number.NaN;
  const agoA = yearAgo ? snapshotTotals(yearAgo).assets : Number.NaN;
  const startA = yearStart ? snapshotTotals(yearStart).assets : Number.NaN;
  return {
    total,
    /** "bez pohl. a dl." */
    withoutClaims: total - snapshotTotals(s).receivables,
    /** "kvartálně" and "Q/Q" */
    quarter: total - prevA,
    quarterPct: div(total - prevA, prevA),
    /** "Y/Y": same quarter a year earlier */
    yoyPct: div(total - agoA, agoA),
    /** "od začátku roku" (+ %) */
    ytd: total - startA,
    ytdPct: div(total - startA, startA),
  };
};

export interface Milestone {
  /** 1, 2, 3 … million CZK */
  million: number;
  /** YYYY-MM-DD, linearly interpolated between the two snapshots around the crossing */
  date: string;
}

const DAY = 86_400_000;

/**
 * When net worth first crossed each whole million. Snapshots are quarterly, so the crossing day is
 * interpolated between the snapshot below and the one at/above the million. A million already
 * reached at the very first snapshot has no known date and is left out.
 */
export const millionMilestones = (snaps: Snapshot[]): Milestone[] => {
  const pts = sortedSnapshots(snaps).map((s) => ({ t: Date.parse(`${s.date}T00:00:00Z`), v: snapshotTotals(s).netWorth }));
  const out: Milestone[] = [];
  let next = Math.floor((pts[0]?.v ?? 0) / 1000) + 1; // first million not yet reached at the start
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    while (b.v >= next * 1000) {
      const frac = b.v === a.v ? 1 : Math.min(1, Math.max(0, (next * 1000 - a.v) / (b.v - a.v)));
      const t = a.t + Math.round(((b.t - a.t) * frac) / DAY) * DAY;
      out.push({ million: next, date: new Date(t).toISOString().slice(0, 10) });
      next++;
    }
  }
  return out;
};

/** How long each million took: days from the previous milestone (the first one has no "from"). */
export const millionGaps = (ms: readonly Milestone[]) =>
  ms.slice(1).map((m, i) => ({
    million: m.million,
    from: ms[i]!.date,
    to: m.date,
    days: Math.round((Date.parse(m.date) - Date.parse(ms[i]!.date)) / DAY),
  }));

/** Average days between consecutive million milestones; NaN with fewer than two. */
export const avgDaysPerMillion = (ms: readonly Milestone[]): number => {
  if (ms.length < 2) return Number.NaN;
  return (Date.parse(ms.at(-1)!.date) - Date.parse(ms[0]!.date)) / DAY / (ms.length - 1);
};

/** Net worth "as of the end of `year`": the latest snapshot closing a quarter of that year or earlier. */
export const yearEndSnapshot = (snaps: Snapshot[], year: number): Snapshot | undefined =>
  sortedSnapshots(snaps)
    .filter((s) => snapshotPeriod(s).year <= year)
    .at(-1);

export interface Growth {
  /** start-of-year assets (snapshot closing Q4 of previous year) */
  start: number;
  plan: number;
  ytd: number;
  ytdPct: number;
  quarters: number[];
  quartersDone: number;
  avgM: number;
  avgQ: number;
  ytdVsPlan: number;
  overPlan: number;
  /** ytd − plan for the finished quarters */
  overPlanYtd: number;
  ytdVsPlanYtd: number;
  yoy: number;
  latest: Snapshot | undefined;
}

export const growth = (snaps: Snapshot[], year: number, settings: Settings): Growth => {
  const start = quarterSnapshot(snaps, year - 1, 4);
  const startAssets = snapshotTotals(start).assets;
  const qSnaps = [1, 2, 3, 4].map((q) => quarterSnapshot(snaps, year, q));
  let prev = startAssets;
  const quarters = qSnaps.map((s) => {
    if (!s) return Number.NaN;
    const a = snapshotTotals(s).assets;
    const g = a - prev;
    prev = a;
    return g;
  });
  const done = qSnaps.filter(Boolean).length;
  const latest = qSnaps.filter(Boolean).at(-1) ?? start;
  const latestAssets = snapshotTotals(latest).assets;
  const ytd = start && done ? latestAssets - startAssets : Number.NaN;
  const plan = startAssets * settings.growthGoalYear;

  const latestPeriod = latest ? snapshotPeriod(latest) : undefined;
  const lastYear = latestPeriod ? quarterSnapshot(snaps, latestPeriod.year - 1, latestPeriod.quarter) : undefined;

  const doneValues = quarters.filter(Number.isFinite);
  return {
    start: startAssets,
    plan,
    ytd,
    ytdPct: div(latestAssets, startAssets) - 1,
    quarters,
    quartersDone: done,
    avgM: div(ytd, done * 3),
    avgQ: doneValues.length ? sum(doneValues) / doneValues.length : Number.NaN,
    ytdVsPlan: div(ytd, plan),
    overPlan: ytd - plan,
    overPlanYtd: ytd - (plan / 4) * done,
    ytdVsPlanYtd: div(ytd, (plan / 4) * done),
    yoy: lastYear ? div(latestAssets, snapshotTotals(lastYear).assets) - 1 : Number.NaN,
    latest,
  };
};

// ---------- budgeting tab ----------

export interface Budget {
  incomeMonthly: { category: Category; value: number }[];
  expenseMonthly: { category: Category; value: number }[];
  /** C2 */ totalIncomeM: number;
  /** C3 */ disposableIncomeM: number;
  /** E2 */ totalExpenseM: number;
  /** E11 */ landM: number;
  /** E3 */ expenseNoLandM: number;
  growthGoalQ: number;
  /** H5 */ savePctNoLand: number;
  /** H6 */ cutExpensesBy: number;
  cutExpensesPct: number;
  /** H7 */ optimalYearBudget: number;
  optimalVsPlan: number;
  /** H8 */ moreIncomeNeeded: number;
  moreIncomePct: number;
  /** H9 */ saveGoalWithLand: number;
  /** H10 */ avgSavedM: number;
  avgSavedPct: number;
  retirementWithdrawal: number;
  retirementNeedByExpenses: number;
  /** H12 */ currentAssets: number;
  /** H13 */ toRetirement: number;
  /** H14 */ yearsToRetirement: number;
  /** H15 */ reserve: number;
  /** H16 */ savedYearly: number;
  /** H17 */ realisticGrowth: number;
  /** H18 */ freeMonthly: number;
  allocation: (AllocationItem & { value: number })[];
  /** yearly investment plan (overview "Investice plán") */
  investPlan: number;
  /** H24 */ yearlyIncome: number;
  /** H25 */ yearlyGrowthGoal: number;
  /** H26 */ missingToGoal: number;
  /** H27 */ yearlyExpenses: number;
  /** H28 */ optimalExpenses: number;
  /** H29 */ goalGapWithReturns: number;
  quitIn: { years: number; months: number; days: number };
  assetTargets: { key: keyof Settings['assetTargets']; label: string; pct: number; value: number }[];
}

/** Calendar difference like DATEDIF Y / YM / MD. */
export const dateDiff = (from: Date, to: Date) => {
  if (to <= from) return { years: 0, months: 0, days: 0 };
  let years = to.getFullYear() - from.getFullYear();
  let months = to.getMonth() - from.getMonth();
  let days = to.getDate() - from.getDate();
  if (days < 0) {
    months -= 1;
    days += new Date(to.getFullYear(), to.getMonth(), 0).getDate();
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  return { years, months, days };
};

const LEGACY_ALLOCATION: { key: keyof Settings['allocation']; label: string }[] = [
  { key: 'cash', label: 'Ponechat v cash' },
  { key: 'btc', label: 'Bitcoin' },
  { key: 'gold', label: 'Zlato' },
  { key: 'etf', label: 'ETF a BRK' },
  { key: 'stocks', label: 'Stock picking' },
];

/** The editable monthly split; old data (fixed five buckets) is converted on the fly. */
export const allocationItems = (settings: Settings): AllocationItem[] =>
  settings.allocations ??
  LEGACY_ALLOCATION.map(({ key, label }) => ({ id: key, label, pct: settings.allocation[key] ?? 0, invest: key !== 'cash' }));

export const budget = (
  exp: PRTable,
  inc: PRTable,
  snaps: Snapshot[],
  year: number,
  settings: Settings,
  today: Date,
): Budget => {
  const incomeMonthly = inc.rows
    .filter((r) => r.category.parentId === null)
    .map((r) => ({ category: r.category, value: r.monthlyPlan }));
  const expenseMonthly = exp.rows
    .filter((r) => r.category.parentId === null)
    .map((r) => ({ category: r.category, value: r.monthlyPlan }));

  const C2 = sum(incomeMonthly.map((x) => x.value));
  const C3 = sum(incomeMonthly.filter((x) => settings.disposableIncomeIds.includes(x.category.id)).map((x) => x.value));
  const E2 = sum(expenseMonthly.map((x) => x.value));
  const E11 = expenseMonthly.find((x) => x.category.id === settings.landCategoryId)?.value ?? 0;
  const E3 = E2 - E11;
  const H4 = settings.saveGoal;
  const H10 = C2 - E2;
  const H6 = C2 * H4 - (H10 + E11);
  const H7 = C2 * 12 * (1 - H4);
  const H8 = (H4 * C2 - (C2 - E3)) / (1 - H4);
  const latest = sortedSnapshots(snaps).at(-1);
  const H12 = snapshotTotals(latest).assets;
  const H11 = settings.retirementTarget;
  const H16 = H10 * 12;
  const H17 = H16 * 1.02 + (H12 * 1.1 - H12);
  const H18 = C3 - E2;
  const H24 = C2 * 12;
  const H25 = snapshotTotals(quarterSnapshot(snaps, year - 1, 4)).assets * settings.growthGoalYear;
  const yearPlanExp = exp.total.plan.realistic;
  const landPlanYear = exp.rows.find((r) => r.category.id === settings.landCategoryId)?.plan.realistic ?? 0;

  const allocation = allocationItems(settings).map((a) => ({ ...a, value: H18 * a.pct }));
  const targetLabels: Record<keyof Settings['assetTargets'], string> = {
    gold: 'Cíl na zlato',
    btc: 'Cíl na BTC',
    cash: 'Cíl na cash',
  };

  return {
    incomeMonthly,
    expenseMonthly,
    totalIncomeM: C2,
    disposableIncomeM: C3,
    totalExpenseM: E2,
    landM: E11,
    expenseNoLandM: E3,
    growthGoalQ: settings.growthGoalYear / 4,
    savePctNoLand: 1 - div(E3, C2),
    cutExpensesBy: H6,
    cutExpensesPct: div(H6, E2),
    optimalYearBudget: H7,
    optimalVsPlan: H7 - yearPlanExp + landPlanYear,
    moreIncomeNeeded: H8,
    moreIncomePct: div(H8, C2),
    saveGoalWithLand: div(C2 * H4 - E11, C2),
    avgSavedM: H10,
    avgSavedPct: 1 - div(E2, C2),
    retirementWithdrawal: H11 * 0.04,
    retirementNeedByExpenses: E3 * 12 * 25,
    currentAssets: H12,
    toRetirement: H11 - H12,
    yearsToRetirement: div(Math.log(div(H11, H12)), Math.log(1 + settings.growthGoalYear)),
    reserve: E2 * settings.reserveMonths,
    savedYearly: H16,
    realisticGrowth: H17,
    freeMonthly: H18,
    allocation,
    investPlan: sum(allocation.filter((a) => a.invest).map((a) => a.value)) * 12,
    yearlyIncome: H24,
    yearlyGrowthGoal: H25,
    missingToGoal: H25 - H16,
    yearlyExpenses: yearPlanExp,
    optimalExpenses: H24 - H25,
    goalGapWithReturns: H17 - H25,
    quitIn: dateDiff(today, new Date(`${settings.quitDate}T00:00:00`)),
    assetTargets: (Object.keys(targetLabels) as (keyof Settings['assetTargets'])[]).map((key) => ({
      key,
      label: targetLabels[key],
      pct: settings.assetTargets[key],
      value: H12 * settings.assetTargets[key],
    })),
  };
};

// ---------- overview tab ----------

export interface FlowKpis {
  plan: number;
  planYtd: number;
  ytd: number;
  avgM: number;
  avgQ: number;
  quarters: number[];
  qtdVsPlanQtd: number;
  ytdVsPlan: number;
  ytdVsPlanYtd: number;
}

const flowKpis = (t: PRTable, year: number, today: Date): FlowKpis => {
  const closed = closedMonths(year, today);
  const plan = t.total.plan.realistic;
  const doneQ = Math.floor(closed / 3);
  const q = currentQuarter(year, today);
  const inQ = closedInQuarter(year, today);
  const qActual = Number.isFinite(q) ? (t.total.quarters[q - 1] ?? 0) : Number.NaN;
  return {
    plan,
    planYtd: (plan / 12) * closed,
    ytd: t.total.ytd,
    avgM: div(t.total.ytd, closed),
    avgQ: doneQ ? sum(t.total.quarters.slice(0, doneQ)) / doneQ : Number.NaN,
    quarters: t.total.quarters,
    qtdVsPlanQtd: div(qActual, (plan / 12) * inQ),
    ytdVsPlan: div(t.total.ytd, plan),
    ytdVsPlanYtd: div(t.total.ytd, (plan / 12) * closed),
  };
};

export interface Investments {
  plan: number;
  ytd: number;
  quarters: number[];
  avgM: number;
  avgQ: number;
  ytdVsPlan: number;
  ytdVsPlanYtd: number;
}

const investments = (txs: Transaction[], plan: number, year: number, today: Date): Investments => {
  const inv = txs.filter((t) => t.kind === 'investment');
  const quarters = [0, 1, 2, 3].map(
    (q) =>
      sum(
        inv
          .filter((t) => Math.floor(monthOf(t.date) / 3) === q)
          .map((t) => t.amount),
      ) / 1000,
  );
  const ytd = sum(quarters);
  const doneQ = Math.floor(closedMonths(year, today) / 3);
  return {
    plan,
    ytd,
    quarters,
    avgM: div(ytd, doneQ * 3),
    avgQ: doneQ ? sum(quarters.slice(0, doneQ)) / doneQ : Number.NaN,
    ytdVsPlan: div(ytd, plan),
    ytdVsPlanYtd: div(ytd, (plan / 4) * doneQ),
  };
};

export interface CategoryPick {
  row: PRRow;
  value: number;
}

const planSoFar = (r: PRRow, months: number) => (r.plan.realistic / 12) * months;

const pickMax = (rows: PRRow[], f: (r: PRRow) => number): CategoryPick | undefined => {
  let best: CategoryPick | undefined;
  for (const row of rows) {
    const value = f(row);
    if (Number.isFinite(value) && value > 0 && (!best || value > best.value)) best = { row, value };
  }
  return best;
};

export interface Overview {
  expenses: FlowKpis;
  incomes: FlowKpis;
  growth: Growth;
  investments: Investments;
  savings: {
    spentRatioQtd: number;
    savedRatioQtd: number;
    savedQtd: number;
    spentRatioYtd: number;
    goal: number;
    savedRatioYtd: number;
    savedYtd: number;
    savedAvgM: number;
    trend: number;
    goalGap: number;
  };
  budget: {
    overCountYtd: number;
    overCountQtd: number;
    topOverQtdAbs?: CategoryPick;
    topOverQtdRel?: CategoryPick;
    topOverYtdAbs?: CategoryPick;
    topOverYtdRel?: CategoryPick;
    topUnderYtdAbs?: CategoryPick;
  };
  netWorth: SnapshotTotals;
  monthly: { month: string; expenses: number; incomes: number; saved: number; savedRatio: number }[];
}

export const overview = (state: FinanceState, today: Date): Overview => {
  const { year } = state;
  const exp = planVsReality(state, 'expense', today);
  const inc = planVsReality(state, 'income', today);
  const b = budget(exp, inc, state.snapshots, year, state.settings, today);
  const expenses = flowKpis(exp, year, today);
  const incomes = flowKpis(inc, year, today);
  const closed = closedMonths(year, today);
  const q = currentQuarter(year, today);
  const inQ = closedInQuarter(year, today);
  const qtdValid = Number.isFinite(q) && inQ > 0;

  const qE = qtdValid ? (expenses.quarters[q - 1] ?? 0) : Number.NaN;
  const qI = qtdValid ? (incomes.quarters[q - 1] ?? 0) : Number.NaN;
  const spentRatioQtd = div(qE, qI);
  const spentRatioYtd = div(expenses.ytd, incomes.ytd);
  const savedYtd = incomes.ytd - expenses.ytd;
  const savedRatioQtd = 1 - spentRatioQtd;
  const savedRatioYtd = 1 - spentRatioYtd;

  const rows = exp.rows;
  const qtdActual = (r: PRRow) => (qtdValid ? (r.quarters[q - 1] ?? 0) : Number.NaN);

  return {
    expenses,
    incomes,
    growth: growth(state.snapshots, year, state.settings),
    investments: investments(state.transactions, b.investPlan, year, today),
    savings: {
      spentRatioQtd,
      savedRatioQtd,
      savedQtd: qI - qE,
      spentRatioYtd,
      goal: b.saveGoalWithLand,
      savedRatioYtd,
      savedYtd,
      savedAvgM: div(savedYtd, closed),
      trend: savedRatioQtd - savedRatioYtd,
      goalGap: savedRatioYtd - b.saveGoalWithLand,
    },
    budget: {
      overCountYtd: closed ? rows.filter((r) => r.ytdPR > 1).length : Number.NaN,
      overCountQtd: qtdValid ? rows.filter((r) => (r.quarterPR[q - 1] ?? 0) > 1).length : Number.NaN,
      topOverQtdAbs: qtdValid ? pickMax(rows, (r) => qtdActual(r) - planSoFar(r, inQ)) : undefined,
      topOverQtdRel: qtdValid ? pickMax(rows, (r) => r.quarterPR[q - 1] ?? Number.NaN) : undefined,
      topOverYtdAbs: pickMax(rows, (r) => r.ytd - planSoFar(r, closed)),
      topOverYtdRel: closed ? pickMax(rows, (r) => r.ytdPR) : undefined,
      topUnderYtdAbs: closed ? pickMax(rows, (r) => planSoFar(r, closed) - r.ytd) : undefined,
    },
    netWorth: snapshotTotals(yearEndSnapshot(state.snapshots, year)),
    monthly: MONTHS.map((month, i) => {
      const e = exp.total.months[i] ?? 0;
      const n = inc.total.months[i] ?? 0;
      return { month, expenses: e, incomes: n, saved: n - e, savedRatio: div(n - e, n) };
    }),
  };
};

/** Waterfall of positive parts, biggest first: each step starts where the previous one ended. */
export function waterfall(parts: readonly { type: string; value: number }[]): {
  total: number;
  steps: { type: string; value: number; start: number }[];
} {
  let start = 0;
  const steps = parts
    .filter((p) => p.value > 0)
    .toSorted((a, b) => b.value - a.value)
    .map((p) => {
      const step = { type: p.type, value: p.value, start };
      start += p.value;
      return step;
    });
  return { total: start, steps };
}
