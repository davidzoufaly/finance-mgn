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

/** One sentence under the title, e.g. "97,9 % plánu k dnešku · zbývá 114,4 z ročního plánu". */
export function planStory(ytd: number, planYtd: number, plan: number, higherIsBetter: boolean) {
  const ratio = planYtd ? ytd / planYtd : Number.NaN;
  const left = plan - ytd;
  const good = Number.isFinite(ratio) && (higherIsBetter ? ratio >= 1 : ratio <= 1);
  const rest = higherIsBetter
    ? left > 0
      ? { label: 'do ročního plánu chybí', value: left }
      : { label: 'roční plán splněn, navíc', value: -left }
    : left >= 0
      ? { label: 'z ročního plánu zbývá', value: left }
      : { label: 'roční plán překročen o', value: -left };
  return { ratio, good, rest };
}
