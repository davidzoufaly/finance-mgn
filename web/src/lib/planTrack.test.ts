import { describe, expect, it } from 'vitest';
import { ACTUAL, PLAN, planStory, planTrack } from './planTrack';

describe('planTrack', () => {
  const rows = planTrack(['Q1', 'Q2', 'Q3', 'Q4'], [10, 20, 30, 40], 120, 2);
  const s = (name: string) => rows.filter((r) => r.series === name).map((r) => r.value);

  it('plan grows evenly to the yearly plan', () => {
    expect(s(PLAN)).toEqual([30, 60, 90, 120]);
  });
  it('actual adds up finished periods only; the rest are gaps', () => {
    const a = s(ACTUAL);
    expect(a.slice(0, 2)).toEqual([10, 30]);
    expect(a.slice(2).every(Number.isNaN)).toBe(true);
  });
});

describe('planStory', () => {
  it('spending: under plan is good, tells what is left of the year', () => {
    expect(planStory(90, 100, 300, false)).toEqual({ ratio: 0.9, good: true, rest: { label: 'z ročního plánu zbývá', value: 210 } });
    expect(planStory(350, 300, 300, false).rest).toEqual({ label: 'roční plán překročen o', value: 50 });
  });
  it('income: over plan is good, tells what is missing or the surplus', () => {
    expect(planStory(110, 100, 300, true).good).toBe(true);
    expect(planStory(110, 100, 300, true).rest).toEqual({ label: 'do ročního plánu chybí', value: 190 });
    expect(planStory(320, 300, 300, true).rest).toEqual({ label: 'roční plán splněn, navíc', value: 20 });
  });
  it('no plan yet → ratio NaN, not good', () => {
    expect(planStory(10, 0, 0, false).ratio).toBeNaN();
    expect(planStory(10, 0, 0, false).good).toBe(false);
  });
});
