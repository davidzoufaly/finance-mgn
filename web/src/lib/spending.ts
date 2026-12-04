/** Spending-by-category math for the Výdaje page. Built on `planVsReality`; converts thousands of CZK to CZK. */
import type { Transaction } from '../../shared/types.ts';
import type { PRRow, PRTable } from './calc';

export type Period = { kind: 'month'; month: number } | { kind: 'quarter'; quarter: number } | { kind: 'year' };

/** Is month (1–12) inside the period? */
export const monthInPeriod = (month: number, period: Period): boolean =>
  period.kind === 'year' ||
  (period.kind === 'month' ? month === period.month : Math.ceil(month / 3) === period.quarter);

export interface SpendLine {
  id: string;
  name: string;
  parentId: string | null;
  /** CZK for the period */
  amount: number;
  /** CZK for the period: realistic/12 (month), realistic/4 (quarter) or realistic/12*closedMonths (year) */
  plan: number;
  /** amount / plan, NaN when plan is 0 */
  ratio: number;
  /** amount / total, 0 when total is 0 */
  share: number;
  children: SpendLine[];
}

export interface Spending {
  /** CZK, equals the PRTable total for the period */
  total: number;
  /** month: total / avg closed month - 1; quarter: total / quarter plan - 1; year: ytdPR - 1; NaN if not computable */
  compare: number;
  compareLabel: string;
  /** 12 monthly totals, CZK */
  months: number[];
  lines: SpendLine[];
}

const K = 1000;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const finiteOrNaN = (n: number) => (Number.isFinite(n) ? n : Number.NaN);

const bySize = (a: SpendLine, b: SpendLine) => {
  const za = a.amount === 0 ? 1 : 0;
  const zb = b.amount === 0 ? 1 : 0;
  return za - zb || b.amount - a.amount;
};

export function spendingFor(table: PRTable, period: Period, closed: number): Spending {
  const amountOf = (r: PRRow) =>
    (period.kind === 'month'
      ? (r.months[period.month - 1] ?? 0)
      : period.kind === 'quarter'
        ? (r.quarters[period.quarter - 1] ?? 0)
        : r.ytd) * K;
  const planOf = (r: PRRow) =>
    (r.plan.realistic / 12) * (period.kind === 'month' ? 1 : period.kind === 'quarter' ? 3 : closed) * K;

  const total = amountOf(table.total);
  const share = (amount: number) => (total === 0 ? 0 : amount / total);
  const make = (r: PRRow, children: SpendLine[]): SpendLine => {
    const amount = amountOf(r);
    const plan = planOf(r);
    return {
      id: r.category.id,
      name: r.category.name,
      parentId: r.category.parentId,
      amount,
      plan,
      ratio: plan === 0 ? Number.NaN : amount / plan,
      share: share(amount),
      children,
    };
  };

  const lines: SpendLine[] = [];
  for (const parent of table.rows.filter((r) => r.category.parentId === null)) {
    const kids = parent.isParent ? table.rows.filter((r) => r.category.parentId === parent.category.id) : [];
    const kidLines = kids.map((k) => make(k, []));
    const direct = amountOf(parent) - sum(kidLines.map((k) => k.amount));
    if (parent.isParent && direct >= 0.5) {
      kidLines.push({
        id: `${parent.category.id}:direct`,
        name: '(přímo)',
        parentId: parent.category.id,
        amount: direct,
        plan: 0,
        ratio: Number.NaN,
        share: share(direct),
        children: [],
      });
    }
    lines.push(make(parent, kidLines.toSorted(bySize)));
  }

  const months = table.total.months.map((m) => m * K);
  let compare = Number.NaN;
  if (period.kind === 'year') {
    compare = finiteOrNaN(table.total.ytdPR - 1);
  } else if (period.kind === 'quarter') {
    // like the sheet's "Q p/r": the quarter against its plan; nothing to compare for a quarter not yet started
    const plan = planOf(table.total);
    if (closed > (period.quarter - 1) * 3 || closed === 12) compare = plan === 0 ? Number.NaN : finiteOrNaN(total / plan - 1);
  } else if (closed > 0 && period.month <= closed + 1) {
    const avg = sum(months.slice(0, closed)) / closed;
    compare = avg === 0 ? Number.NaN : finiteOrNaN(total / avg - 1);
  }

  return {
    total,
    compare,
    compareLabel:
      period.kind === 'month' ? 'vs. průměr měsíce' : period.kind === 'quarter' ? 'vs. plán čtvrtletí' : 'vs. plán YTD',
    months,
    lines: lines.toSorted(bySize),
  };
}

/** Transactions of `kind` with no category; `txs` are already filtered to the year. */
export function uncategorized(txs: Transaction[], kind: 'expense' | 'income', period: Period): Transaction[] {
  return txs.filter(
    (t) => t.kind === kind && !t.categoryId && monthInPeriod(Number(t.date.slice(5, 7)), period),
  );
}
