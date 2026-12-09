import { describe, expect, it } from 'vitest';
import { scenario, zoneOf } from './analysis';

describe('scenario', () => {
  // valuation.py scenarios --price 63.42 --eps 3.05 --years 4 --div-yield 1.2 --case base:15:22
  it('matches valuation.py', () => {
    const r = scenario({ price: 63.42, eps: 3.05, years: 4, dividend: 0.012 * 63.42 }, 15, 22);
    expect(r.epsEnd).toBeCloseTo(5.3344, 3);
    expect(r.target).toBeCloseTo(117.36, 1);
    expect(r.yearly).toBeCloseTo(0.1663, 3);
    expect(r.withDiv).toBeCloseTo(0.1783, 3);
  });
  it('is NaN with no price', () => {
    expect(scenario({ price: 0, eps: 1, years: 4, dividend: 0 }, 10, 20).yearly).toBeNaN();
  });
});

describe('dividend', () => {
  // valuation.py scenarios --price 100 --eps 10 --years 4 --dividend 7 --case base:18.92:10 → +div 25.9 %
  it('keeps the dividend per share, so its yield follows the price', () => {
    const r = scenario({ price: 100, eps: 10, years: 4, dividend: 7 }, 18.92, 10);
    expect(r.withDiv).toBeCloseTo(0.259, 3);
    expect(scenario({ price: 200, eps: 10, years: 4, dividend: 7 }, 18.92, 10).withDiv - (0 + 0.035)).toBeCloseTo(0, 3);
  });
});

describe('zoneOf', () => {
  const zones = [
    { from: null, to: 80 },
    { from: 80, to: 96 },
    { from: 96, to: null },
  ];
  it('finds the zone, top edge inclusive', () => {
    expect(zoneOf(zones, 50)).toBe(0);
    expect(zoneOf(zones, 80)).toBe(0);
    expect(zoneOf(zones, 80.01)).toBe(1);
    expect(zoneOf(zones, 200)).toBe(2);
  });
});
