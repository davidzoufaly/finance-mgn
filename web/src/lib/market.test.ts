import { describe, expect, it } from 'vitest';
import { parseIntraday, parsePseIndex, periodReturns } from './market.ts';

const chart = (meta: object, close: (number | null)[]) => ({
  chart: { result: [{ meta, indicators: { quote: [{ close }] } }] },
});

describe('parseIntraday', () => {
  it("the price, the change against the previous close and the day's points", () => {
    const q = parseIntraday(
      chart({ regularMarketPrice: 110, chartPreviousClose: 100, currency: 'USD' }, [101, null, 105, 110]),
      '^X',
      'X',
    )!;
    expect(q.price).toBe(110);
    expect(q.previousClose).toBe(100);
    expect(q.changePct).toBeCloseTo(0.1);
    expect(q.points).toEqual([101, 105, 110]);
    expect(q.currency).toBe('USD');
  });
  it('the last point when the meta has no price; no change without a previous close', () => {
    const q = parseIntraday(chart({}, [5, 6]), '^X', 'X')!;
    expect(q.price).toBe(6);
    expect(Number.isNaN(q.changePct)).toBe(true);
  });
  it('nothing usable: null', () => {
    expect(parseIntraday({ chart: { result: [] } }, '^X', 'X')).toBeNull();
    expect(parseIntraday(null, '^X', 'X')).toBeNull();
  });
});

describe('parseIntraday: open or closed', () => {
  const meta = {
    regularMarketPrice: 1,
    chartPreviousClose: 1,
    currentTradingPeriod: { regular: { start: 1000, end: 2000 } },
  };
  it('open inside the regular session, closed outside it', () => {
    expect(parseIntraday(chart(meta, [1]), 'X', 'X', 1500_000)!.open).toBe(true);
    expect(parseIntraday(chart(meta, [1]), 'X', 'X', 2500_000)!.open).toBe(false);
    expect(parseIntraday(chart(meta, [1]), 'X', 'X', 500_000)!.open).toBe(false);
  });
  it('unknown without a session', () => {
    expect(parseIntraday(chart({ regularMarketPrice: 1 }, [1]), 'X', 'X')!.open).toBeUndefined();
  });
});

describe('periodReturns', () => {
  const closes: [string, number][] = [
    ['2025-06-06', 80], // a year back, its last close before 2025-06-08 (a weekend)
    ['2025-12-08', 90],
    ['2025-12-31', 100],
    ['2026-03-06', 110],
    ['2026-06-08', 120],
  ];
  it('against the last close on or before each start', () => {
    const r = periodReturns(closes, 132, '2026-06-08');
    expect(r.ytd).toBeCloseTo(0.32); // 132 / 100
    expect(r.m3).toBeCloseTo(0.2); // 132 / 110 (2026-03-08 → the close of 2026-03-06)
    expect(r.m6).toBeCloseTo(132 / 90 - 1); // 2025-12-08
    expect(r.y1).toBeCloseTo(132 / 80 - 1); // 2025-06-08 → 2025-06-06
  });
  it('a period the closes do not reach is left out', () => {
    expect(periodReturns([['2026-05-01', 100]], 110, '2026-06-08')).toEqual({});
  });
  it('a month without that day ends on its last day', () => {
    const r = periodReturns([['2026-02-28', 100]], 110, '2026-05-31');
    expect(r.m3).toBeCloseTo(0.1);
  });
});

describe('parsePseIndex', () => {
  it('daily closes by the Prague day', () => {
    // 2026-12-07 16:15 UTC and 2025-12-31 23:30 UTC (already 1. 1. in Prague)
    const json = {
      data: {
        value: [
          [Date.UTC(2025, 11, 31, 23, 30), 2000],
          [Date.UTC(2026, 11, 7, 16, 15), 2552.38],
          ['x', 1],
        ],
      },
    };
    expect(parsePseIndex(json)).toEqual([
      ['2026-01-01', 2000],
      ['2026-12-07', 2552.38],
    ]);
  });
  it('not a chart: nothing', () => {
    expect(parsePseIndex({ error: 'x' })).toEqual([]);
    expect(parsePseIndex(null)).toEqual([]);
  });
});
