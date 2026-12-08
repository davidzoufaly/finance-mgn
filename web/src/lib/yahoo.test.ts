import { describe, expect, it } from 'vitest';
import { foreignOrigin, fxSymbol, needsFetch, parseChart, splitShifted } from './yahoo';

/** 2026-12-03 09:00 UTC and the next two days, as Yahoo's daily bar timestamps */
const D1 = Date.UTC(2026, 11, 3, 8) / 1000;
const D2 = Date.UTC(2026, 11, 4, 8) / 1000;
const D3 = Date.UTC(2026, 11, 5, 8) / 1000;

const chart = (meta: Record<string, unknown>, timestamp: number[], close: (number | null)[]) => ({
  chart: { result: [{ meta, timestamp, indicators: { quote: [{ close }] } }], error: null },
});

describe('parseChart', () => {
  it('parses price, previous close, currency and daily closes', () => {
    const r = parseChart(
      chart(
        {
          currency: 'EUR',
          symbol: 'VWCE.DE',
          regularMarketPrice: 167.74,
          regularMarketTime: D2,
          chartPreviousClose: 168.96,
          gmtoffset: 3600,
          exchangeTimezoneName: 'Europe/Berlin',
        },
        [D1, D2],
        [167, null],
      ),
    );
    expect(r).toEqual({
      symbol: 'VWCE.DE',
      currency: 'EUR',
      priceDivisor: 1,
      price: 167.74,
      previousClose: 167,
      closes: [['2026-12-03', 167]],
      splits: [],
    });
  });

  it('dates bars by the exchange time zone, not a fixed offset', () => {
    // 2026-07-01 22:30 UTC is already 2. 7. in Prague (summer time, UTC+2), but 1. 7. with a winter +1 offset
    const t = Date.UTC(2026, 6, 1, 22, 30) / 1000;
    const r = parseChart(
      chart({ currency: 'CZK', symbol: 'CEZ.PR', regularMarketPrice: 1, gmtoffset: 3600, exchangeTimezoneName: 'Europe/Prague' }, [t], [1]),
    );
    expect(r?.closes[0]?.[0]).toBe('2026-07-02');
  });

  it('previous close comes from the daily closes', () => {
    const r = parseChart(
      chart(
        {
          currency: 'USD',
          symbol: 'GOOG',
          regularMarketPrice: 105,
          regularMarketTime: D3 + 3600,
          chartPreviousClose: 50,
          exchangeTimezoneName: 'America/New_York',
        },
        [D1, D2, D3],
        [100, 102, 104],
      ),
    );
    expect(r?.previousClose).toBe(102);
  });

  it('falls back to meta.previousClose when no earlier close exists', () => {
    const r = parseChart(
      chart(
        { currency: 'USD', symbol: 'X', regularMarketPrice: 10, regularMarketTime: D1, previousClose: 9, exchangeTimezoneName: 'UTC' },
        [D1],
        [10],
      ),
    );
    expect(r?.previousClose).toBe(9);
  });

  it('divides pence by 100', () => {
    const r = parseChart(
      chart({ currency: 'GBp', symbol: 'EWG.L', regularMarketPrice: 104.4, regularMarketTime: D2, exchangeTimezoneName: 'Europe/London' }, [D1, D2], [100, 104.4]),
    );
    expect(r?.currency).toBe('GBP');
    expect(r?.priceDivisor).toBe(100);
    expect(r?.price).toBeCloseTo(1.044, 10);
    expect(r?.previousClose).toBeCloseTo(1, 10);
    expect(r?.closes.map(([, c]) => c)).toEqual([1, 1.044]);
  });

  it('returns null for an error response', () => {
    expect(parseChart({ chart: { result: null, error: { code: 'Not Found' } } })).toBeNull();
    expect(parseChart({})).toBeNull();
  });
});

describe('fxSymbol', () => {
  it('names the Kč rate of a currency', () => {
    expect(fxSymbol('USD')).toBe('USDCZK=X');
    expect(fxSymbol('CZK')).toBeNull();
  });
});

describe('needsFetch', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();
  it('a fresh quote waits 15 minutes', () => {
    expect(needsFetch({ fetchedAt: ago(10) }, now)).toBe(false);
    expect(needsFetch({ fetchedAt: ago(16) }, now)).toBe(true);
    expect(needsFetch({}, now)).toBe(true);
  });
  it('a failed attempt backs off 15 minutes, an unknown symbol a day', () => {
    expect(needsFetch({ attemptAt: ago(5), attempt: 'failed' }, now)).toBe(false);
    expect(needsFetch({ attemptAt: ago(20), attempt: 'failed' }, now)).toBe(true);
    expect(needsFetch({ attemptAt: ago(120), attempt: 'unknown' }, now)).toBe(false);
    expect(needsFetch({ attemptAt: ago(25 * 60), attempt: 'unknown' }, now)).toBe(true);
  });
  it('a stale quote with a recent failed attempt still waits', () => {
    expect(needsFetch({ fetchedAt: ago(60), attemptAt: ago(3), attempt: 'failed' }, now)).toBe(false);
  });
});

describe('parseChart splits', () => {
  it('reads split events as dated ratios, oldest first', () => {
    const json = chart({ currency: 'USD', symbol: 'NVDA', regularMarketPrice: 1, exchangeTimezoneName: 'America/New_York' }, [D1], [1]) as {
      chart: { result: { events?: unknown }[] };
    };
    json.chart.result[0]!.events = {
      splits: {
        '1718026200': { date: 1718026200, numerator: 10, denominator: 1, splitRatio: '10:1' },
        '1626787800': { date: 1626787800, numerator: 4, denominator: 1, splitRatio: '4:1' },
      },
    };
    expect(parseChart(json)?.splits).toEqual([
      ['2021-07-20', 4],
      ['2024-06-10', 10],
    ]);
  });
  it('no events: no splits', () => {
    expect(parseChart(chart({ currency: 'USD', symbol: 'X', regularMarketPrice: 1 }, [D1], [1]))?.splits).toEqual([]);
  });
});

describe('parseChart spin-off adjustments', () => {
  it('ignores a "split" that is not a clean share ratio (IBM / Kyndryl 1046:1000)', () => {
    const json = chart({ currency: 'USD', symbol: 'IBM', regularMarketPrice: 1, exchangeTimezoneName: 'America/New_York' }, [D1], [1]) as {
      chart: { result: { events?: unknown }[] };
    };
    json.chart.result[0]!.events = {
      splits: {
        '1636003800': { date: 1636003800, numerator: 1046, denominator: 1000 },
        '1189517400': { date: 1189517400, numerator: 3, denominator: 2 },
      },
    };
    expect(parseChart(json)?.splits).toEqual([['2007-09-11', 1.5]]);
  });
});

describe('parseChart reverse splits', () => {
  it('a 1:100 reverse split is a real split', () => {
    const json = chart({ currency: 'USD', symbol: 'X', regularMarketPrice: 1, exchangeTimezoneName: 'UTC' }, [D1], [1]) as {
      chart: { result: { events?: unknown }[] };
    };
    json.chart.result[0]!.events = { splits: { '1718026200': { date: 1718026200, numerator: 1, denominator: 100 } } };
    expect(parseChart(json)?.splits).toEqual([['2024-06-10', 0.01]]);
  });
});

describe('splitShifted', () => {
  const stored = new Map([
    ['2026-12-03', 100],
    ['2026-12-04', 101],
  ]);
  it('the last stored day was intraday: its move is no split', () => {
    expect(splitShifted(stored, '2026-12-04', [['2026-12-03', 100], ['2026-12-04', 108]])).toBe(false);
  });
  it('an earlier day that moved more than 1 % means Yahoo re-adjusted the history', () => {
    expect(splitShifted(stored, '2026-12-04', [['2026-12-03', 10], ['2026-12-04', 10.1]])).toBe(true);
  });
});

describe('foreignOrigin', () => {
  it('only the app itself may change data', () => {
    expect(foreignOrigin(undefined)).toBe(false);
    expect(foreignOrigin('http://localhost:5173')).toBe(false);
    expect(foreignOrigin('http://127.0.0.1:8787')).toBe(false);
    expect(foreignOrigin('https://evil.example')).toBe(true);
    expect(foreignOrigin('null')).toBe(true);
  });
});
