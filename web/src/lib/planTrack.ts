/** "Are we on plan?" as a story: cumulative actual vs. a straight plan line over the year. */
import type { SeriesRow } from '../components/charts';

export const PLAN = 'Plán';
export const ACTUAL = 'Skutečnost';

/**
 * Rows for a two-line chart: the plan grows evenly to the yearly plan, the actual line adds up
 * each finished period (`done` of them); later periods are gaps.
 */
export function planTrack(labels: readonly string[], values: readonly number[], plan: number, done: number): SeriesRow[] {
  const n = labels.length;
  let sum = 0;
  return labels.flatMap((x, i) => {
    sum += values[i] ?? 0;
    return [
      { x, series: PLAN, value: (plan * (i + 1)) / n },
      { x, series: ACTUAL, value: i < done ? sum : Number.NaN },
    ];
  });
}
