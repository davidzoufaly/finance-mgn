import { describe, expect, it } from 'vitest';
import type { PortfolioData, Trade } from '../../shared/types.ts';
import { buildPositions, closeOn, fxOn, isoLocal, portfolioTotals, realizedInYear } from './portfolio';

let nextId = 1;
const trade = (t: Partial<Trade> & Pick<Trade, 'symbol' | 'date' | 'side' | 'quantity' | 'price'>): Trade => ({
  id: nextId++,
  source: 'yahoo-csv',
  broker: 'fio',
  currency: t.symbol.endsWith('.PR') ? 'CZK' : 'USD',
  fee: 0,
  feeCurrency: '',
  feeEstimated: false,
  ...t,
});

const TODAY = '2026-12-07';
/** USDCZK: 20 until 2026-06-30, then 25 */
const usd: [string, number][] = [
  ['2025-01-02', 20],
  ['2026-07-01', 25],
];

const data = (trades: Trade[], extra: Partial<PortfolioData> = {}): PortfolioData => ({
  trades,
  quotes: {
    AAA: { symbol: 'AAA', price: 310, previousClose: 300, currency: 'USD', fetchedAt: '' },
    'BBB.PR': { symbol: 'BBB.PR', price: 120, previousClose: 100, currency: 'CZK', fetchedAt: '' },
  },
  history: {
    'USDCZK=X': usd,
    AAA: [
      ['2025-06-02', 90],
      ['2025-12-30', 140],
      ['2025-12-31', 150],
      ['2026-12-04', 300],
    ],
  },
  skipSymbols: [],
  ...extra,
});

const buys = [
  trade({ symbol: 'AAA', date: '2025-06-02', side: 'buy', quantity: 10, price: 100 }),
  trade({ symbol: 'AAA', date: '2026-08-03', side: 'buy', quantity: 10, price: 200 }),
];
const sell = trade({ symbol: 'AAA', date: '2026-09-01', side: 'sell', quantity: 5, price: 300 });

describe('closeOn', () => {
  const s: [string, number][] = [
    ['2026-12-03', 1],
    ['2026-12-04', 2],
  ];
  it('a Saturday gets Friday’s close', () => expect(closeOn(s, '2026-12-05')).toBe(2));
  it('the day itself', () => expect(closeOn(s, '2026-12-03')).toBe(1));
  it('before the first close there is none', () => expect(closeOn(s, '2026-12-02')).toBeUndefined());
  it('no series', () => expect(closeOn(undefined, '2026-12-02')).toBeUndefined());
});

describe('fxOn', () => {
  it('Kč is 1, others from history, unknown is NaN', () => {
    const d = data([]);
    expect(fxOn(d, 'CZK', TODAY)).toBe(1);
    expect(fxOn(d, 'USD', '2026-08-03')).toBe(25);
    expect(fxOn(d, 'GBP', TODAY)).toBeNaN();
    expect(fxOn(d, '', TODAY)).toBeNaN();
  });
});

describe('isoLocal', () => {
  it('is the local calendar day, also just after midnight', () => {
    expect(isoLocal(new Date(2026, 11, 7, 0, 30))).toBe('2026-12-07');
  });
});

describe('buildPositions', () => {
  it('average cost over buys at different rates', () => {
    const p = buildPositions(data(buys), TODAY, TODAY).open[0]!;
    expect(p.avgPrice).toBe(150);
    expect(p.cost).toBe(20 * 1000 + 25 * 2000);
    expect(p.costCcy).toBe(3000);
  });

  it('a sell realizes gain against the Kč cost at buy-day rates', () => {
    const { open } = buildPositions(data([...buys, sell]), TODAY, TODAY);
    const p = open[0]!;
    const row = p.trades.find((t) => t.side === 'sell')!;
    expect(row.realized).toBe(750);
    expect(row.realizedCzk).toBe(5 * 300 * 25 - 70_000 * (5 / 20));
    expect(row.realizedCzk).toBe(20_000);
    expect(p.realizedCzk).toBe(20_000);
    expect(p.avgPrice).toBe(150);
    expect(p.quantity).toBe(15);
    expect(p.cost).toBe(52_500);
    expect(row.amountCzk).toBe(37_500);
  });

  it('today: value and day gain from the quote', () => {
    const p = buildPositions(data([...buys, sell]), TODAY, TODAY).open[0]!;
    expect(p.price).toBe(310);
    expect(p.value).toBe(15 * 310 * 25);
    expect(p.valueCcy).toBe(15 * 310);
    expect(p.dayGain).toBe(15 * 10 * 25);
    expect(p.dayPct).toBeCloseTo(10 / 300, 10);
    expect(p.gain).toBe(15 * 310 * 25 - 52_500);
    expect(p.gainPct).toBeCloseTo((15 * 310 * 25 - 52_500) / 52_500, 10);
    expect(p.gainCcy).toBe(15 * (310 - 150));
  });

  it('a past day: price from history, previous close the day before, quote ignored', () => {
    const p = buildPositions(data([buys[0]!]), '2025-12-31', TODAY).open[0]!;
    expect(p.price).toBe(150);
    expect(p.previousClose).toBe(140);
    expect(p.value).toBe(10 * 150 * 20);
  });

  it('trades after the day are left out', () => {
    const p = buildPositions(data([...buys, sell]), '2025-12-31', TODAY).open[0]!;
    expect(p.quantity).toBe(10);
  });

  it('fees are summed in Kč at the trade day’s rate', () => {
    const t = trade({ symbol: 'AAA', date: '2026-08-03', side: 'buy', quantity: 1, price: 200, fee: 8, feeCurrency: 'USD' });
    const p = buildPositions(data([t]), TODAY, TODAY).open[0]!;
    expect(p.fees).toBe(200);
    expect(p.trades[0]!.feeCzk).toBe(200);
  });

  it('a fully sold position is closed', () => {
    const out = buildPositions(
      data([buys[0]!, trade({ symbol: 'AAA', date: '2026-09-01', side: 'sell', quantity: 10, price: 300 })]),
      TODAY,
      TODAY,
    );
    expect(out.open).toEqual([]);
    expect(out.closed.map((p) => p.symbol)).toEqual(['AAA']);
    expect(out.closed[0]!.realizedCzk).toBe(10 * 300 * 25 - 20_000);
  });

  it('selling more than held sells what is held and warns', () => {
    const out = buildPositions(
      data([buys[0]!, trade({ symbol: 'AAA', date: '2026-09-01', side: 'sell', quantity: 30, price: 300 })]),
      TODAY,
      TODAY,
    );
    const p = out.closed[0]!;
    expect(p.quantity).toBe(0);
    expect(out.warnings).toEqual(['AAA: prodej víc kusů, než je drženo']);
    expect(Number.isNaN(p.realizedCzk)).toBe(false);
    expect(p.realizedCzk).toBe(10 * 300 * 25 - 20_000);
  });

  it('a symbol with no price: listed by cost, no value or gain', () => {
    const out = buildPositions(data([trade({ symbol: 'ZZZ', date: '2026-08-03', side: 'buy', quantity: 2, price: 50 })]), TODAY, TODAY);
    const p = out.open[0]!;
    expect(p.cost).toBe(2500);
    expect(p.value).toBeUndefined();
    expect(p.gain).toBeUndefined();
  });

  it('a trade in an unknown currency gets no Kč values and no NaN leaks', () => {
    const out = buildPositions(
      data([trade({ symbol: 'Q.AS', date: '2026-08-03', side: 'buy', quantity: 2, price: 50, currency: '' })]),
      TODAY,
      TODAY,
    );
    const t = portfolioTotals(out);
    expect(out.open[0]!.value).toBeUndefined();
    for (const v of [t.value, t.cost, t.unrealized, t.realized, t.fees, t.gain, t.dayGain]) expect(Number.isNaN(v)).toBe(false);
  });

  it('open positions sorted by value', () => {
    const out = buildPositions(
      data([buys[0]!, trade({ symbol: 'BBB.PR', date: '2026-08-03', side: 'buy', quantity: 1, price: 100 })]),
      TODAY,
      TODAY,
    );
    expect(out.open.map((p) => p.symbol)).toEqual(['AAA', 'BBB.PR']);
  });
});

describe('portfolioTotals', () => {
  it('adds positions up; an unpriced one adds cost but no loss', () => {
    const out = buildPositions(
      data([...buys, sell, trade({ symbol: 'ZZZ', date: '2026-08-03', side: 'buy', quantity: 2, price: 50 })]),
      TODAY,
      TODAY,
    );
    const t = portfolioTotals(out);
    expect(t.value).toBe(15 * 310 * 25);
    expect(t.cost).toBe(52_500 + 2500);
    expect(t.unrealized).toBe(15 * 310 * 25 - 52_500);
    expect(t.realized).toBe(20_000);
    expect(t.gain).toBe(t.unrealized + 20_000);
    expect(t.gainPct).toBeCloseTo(t.gain / (20_000 + 50_000 + 2500), 10);
    expect(t.dayGain).toBe(3750);
    expect(t.dayPct).toBeCloseTo(3750 / (t.value - 3750), 10);
  });

  it('holdings by currency, in their own units, Kč first', () => {
    const out = buildPositions(
      data([...buys, sell, trade({ symbol: 'BBB.PR', date: '2026-08-03', side: 'buy', quantity: 3, price: 100 })]),
      TODAY,
      TODAY,
    );
    expect(portfolioTotals(out).byCurrency).toEqual([
      { currency: 'CZK', value: 360 },
      { currency: 'USD', value: 15 * 310 },
    ]);
  });
});

describe('realizedInYear', () => {
  it('counts only sells of that year', () => {
    const out = buildPositions(
      data([...buys, sell, trade({ symbol: 'AAA', date: '2025-07-01', side: 'sell', quantity: 1, price: 95 })]),
      TODAY,
      TODAY,
    );
    expect(realizedInYear(out, 2026)).toBe(out.open[0]!.trades.find((t) => t.date === '2026-09-01')!.realizedCzk);
    expect(realizedInYear(out, 2024)).toBe(0);
  });
});
