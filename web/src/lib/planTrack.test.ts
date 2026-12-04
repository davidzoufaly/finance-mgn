import { describe, expect, it } from 'vitest';
import { ACTUAL, PLAN, planTrack } from './planTrack';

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
