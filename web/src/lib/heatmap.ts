/** Year calendar heatmap (GitHub style): one cell per day, weeks as columns, Monday first. */
import type { Transaction } from '../../shared/types.ts';

export interface HeatCell {
  /** YYYY-MM-DD */
  date: string;
  /** CZK */
  total: number;
  count: number;
  /** 0 = nothing, 1–4 = rank among the non-empty days (biggest = 4) */
  level: 0 | 1 | 2 | 3 | 4;
}

export interface YearHeat {
  /** columns of 7 (Mon … Sun); null = a day outside the year */
  weeks: (HeatCell | null)[][];
  /** 12 month totals with their own levels */
  months: (Omit<HeatCell, 'date'> & { month: number })[];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Levels by rank among the non-zero values (smallest → 1, biggest → 4), so one huge day doesn't wash
 * out the rest and a handful of days still spread over the scale.
 */
const leveller = (values: number[]) => {
  const nz = values.filter((v) => v > 0).toSorted((a, b) => a - b);
  return (v: number): HeatCell['level'] => {
    if (v <= 0) return 0;
    if (nz.length <= 1) return 4;
    let i = nz.length - 1;
    while (i > 0 && nz[i]! > v) i--;
    return (1 + Math.round((i / (nz.length - 1)) * 3)) as HeatCell['level'];
  };
};

export function yearHeat(txs: readonly Transaction[], year: number, kind: 'expense' | 'income'): YearHeat {
  const byDay = new Map<string, { total: number; count: number }>();
  for (const t of txs) {
    if (t.kind !== kind || !t.date.startsWith(`${year}-`)) continue;
    const d = byDay.get(t.date) ?? { total: 0, count: 0 };
    d.total += t.amount;
    d.count += 1;
    byDay.set(t.date, d);
  }
  const dayLevel = leveller([...byDay.values()].map((d) => d.total));

  const first = new Date(Date.UTC(year, 0, 1));
  const start = new Date(first);
  start.setUTCDate(first.getUTCDate() - ((first.getUTCDay() + 6) % 7)); // back to Monday
  const weeks: (HeatCell | null)[][] = [];
  for (let d = new Date(start); d.getUTCFullYear() <= year; ) {
    const week: (HeatCell | null)[] = [];
    for (let i = 0; i < 7; i++, d.setUTCDate(d.getUTCDate() + 1)) {
      if (d.getUTCFullYear() !== year) {
        week.push(null);
        continue;
      }
      const date = iso(d);
      const v = byDay.get(date) ?? { total: 0, count: 0 };
      week.push({ date, ...v, level: dayLevel(v.total) });
    }
    weeks.push(week);
    if (d.getUTCFullYear() > year) break;
  }

  const m = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, total: 0, count: 0 }));
  for (const [date, v] of byDay) {
    const x = m[Number(date.slice(5, 7)) - 1]!;
    x.total += v.total;
    x.count += v.count;
  }
  const monthLevel = leveller(m.map((x) => x.total));
  return { weeks, months: m.map((x) => ({ ...x, level: monthLevel(x.total) })) };
}
