import { describe, expect, it } from 'vitest';
import type { PortfolioData, Trade } from '../../shared/types.ts';
import {
  allTimeHigh,
  mergeBrokers,
  mergeIncome,
  type Position,
  averageHold,
  buildPositions,
  daysText,
  heldText,
  incomeByPosition,
  movers,
  cashFlows,
  cashInCzk,
  periodChange,
  seriesStart,
  fioImportGuard,
  expectedIncomeInYear,
  incomeInYear,
  lotChange,
  closeOn,
  fxOn,
  isoLocal,
  portfolioTotals,
  realizedInYear,
  returns,
  tradeMarks,
  valueSeries,
  xirr,
} from './portfolio';

let nextId = 1;
const trade = (t: Partial<Trade> & Pick<Trade, 'symbol' | 'date' | 'side' | 'quantity' | 'price'>): Trade => ({
  id: nextId++,
  source: 'fio-csv',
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
  ...extra,
});

const buys = [
  trade({ symbol: 'AAA', date: '2025-06-02', side: 'buy', quantity: 10, price: 100 }),
  trade({ symbol: 'AAA', date: '2026-08-03', side: 'buy', quantity: 10, price: 200 }),
];
const sell = trade({ symbol: 'AAA', date: '2026-09-01', side: 'sell', quantity: 5, price: 300 });

describe('mergeBrokers', () => {
  const part = (broker: 'fio' | 't212', over: Partial<Position>): Position =>
    ({
      key: `BRK-B|${broker}`,
      symbol: 'BRK-B',
      broker,
      currency: 'USD',
      price: 500,
      dayPct: 0.01,
      realizedCzk: 0,
      soldCost: 0,
      realizedFxCzk: 0,
      spreadCzk: 0,
      fees: 0,
      trades: [],
      ...over,
    }) as Position;

  it('adds up a stock held at two brokers into one row', () => {
    const [m, ...rest] = mergeBrokers([
      part('fio', { quantity: 10, cost: 80_000, costCcy: 4000, value: 110_000, valueCcy: 5000, dayGain: 1000, gainCcy: 1000 }),
      part('t212', { quantity: 5, cost: 50_000, costCcy: 2250, value: 55_000, valueCcy: 2500, dayGain: 500, gainCcy: 250 }),
    ]);
    expect(rest).toEqual([]);
    expect(m).toMatchObject({
      key: 'BRK-B|*',
      brokers: ['fio', 't212'],
      quantity: 15,
      avgPrice: 6250 / 15,
      cost: 130_000,
      value: 165_000,
      gain: 35_000,
      dayGain: 1500,
      dayPct: 0.01,
      gainCcy: 1250,
    });
    expect(m?.gainPct).toBeCloseTo(35 / 130);
  });

  it('leaves the value out when one part has no price', () => {
    const [m] = mergeBrokers([
      part('fio', { quantity: 1, cost: 1, costCcy: 1, value: 2 }),
      part('t212', { quantity: 1, cost: 1, costCcy: 1, value: undefined }),
    ]);
    expect(m?.value).toBeUndefined();
    expect(m?.gain).toBeUndefined();
  });

  it('keeps a stock at one broker as it is', () => {
    const p = part('fio', { quantity: 1, cost: 1, costCcy: 1 });
    expect(mergeBrokers([p])).toEqual([{ ...p, brokers: ['fio'] }]);
  });

  it('adds up what both parts paid out', () => {
    const [m] = mergeBrokers([part('fio', { quantity: 1 }), part('t212', { quantity: 1 })]);
    const income = new Map([
      ['BRK-B|fio', { dividends: 10, tax: -1, other: 0, net: 9 }],
      ['BRK-B|t212', { dividends: 5, tax: -1, other: -1, net: 3 }],
    ]);
    expect(mergeIncome(income, m!)).toEqual({ dividends: 15, tax: -2, other: -1, net: 12 });
  });
});

describe('allTimeHigh', () => {
  it('takes the highest close up to the day shown, not after it', () => {
    expect(allTimeHigh(data([]), 'AAA', '2025-12-31')).toEqual({ date: '2025-12-31', price: 150 });
    expect(allTimeHigh(data([]), 'AAA', '2026-12-08')).toEqual({ date: '2026-12-04', price: 300 });
  });

  it('counts the highs from before the history the page has, and a higher price today', () => {
    expect(allTimeHigh(data([], { earlierHigh: { AAA: ['2021-11-05', 500] } }), 'AAA', '2026-12-08')).toEqual({
      date: '2021-11-05',
      price: 500,
    });
    expect(allTimeHigh(data([]), 'AAA', '2026-12-08', 320)).toEqual({ date: '2026-12-08', price: 320 });
  });

  it('knows nothing without a price', () => {
    expect(allTimeHigh(data([]), 'ZZZ', '2026-12-08')).toBeUndefined();
  });
});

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
    // the gain on what the sold shares cost
    expect(out.closed[0]!.soldCost).toBe(20_000);
    expect(out.closed[0]!.realizedPct).toBeCloseTo((10 * 300 * 25 - 20_000) / 20_000);
  });

  it('selling more than held counts the rest as free shares (a spin-off) and warns', () => {
    const out = buildPositions(
      data([buys[0]!, trade({ symbol: 'AAA', date: '2026-09-01', side: 'sell', quantity: 30, price: 300 })]),
      TODAY,
      TODAY,
    );
    const p = out.closed[0]!;
    expect(p.quantity).toBe(0);
    expect(out.warnings).toEqual(['AAA: prodáno víc kusů, než bylo koupeno — zbytek počítám s nulovou cenou (např. spin-off)']);
    expect(Number.isNaN(p.realizedCzk)).toBe(false);
    expect(p.realizedCzk).toBe(30 * 300 * 25 - 20_000);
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
    // the unpriced ZZZ counts at its cost, like the chart and the returns do
    expect(t.value).toBe(15 * 310 * 25 + 2500);
    expect(t.cost).toBe(52_500 + 2500);
    expect(t.unrealized).toBe(15 * 310 * 25 - 52_500);
    expect(t.realized).toBe(20_000);
    expect(t.gain).toBe(t.unrealized + 20_000);
    expect(t.gainPct).toBeCloseTo(t.gain / (20_000 + 50_000 + 2500), 10);
    expect(t.dayGain).toBe(3750);
    expect(t.dayPct).toBeCloseTo(3750 / (15 * 310 * 25 - 3750), 10);
  });

  it('holdings by currency, in their own units, biggest (in Kč) first', () => {
    const out = buildPositions(
      data([...buys, sell, trade({ symbol: 'BBB.PR', date: '2026-08-03', side: 'buy', quantity: 3, price: 100 })]),
      TODAY,
      TODAY,
    );
    expect(portfolioTotals(out).byCurrency).toEqual([
      { currency: 'USD', value: 15 * 310, czk: 15 * 310 * 25 },
      { currency: 'CZK', value: 360, czk: 360 },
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

describe('xirr', () => {
  it('10 % in a year', () => {
    expect(
      xirr([
        { date: '2020-01-01', amount: -1000 },
        { date: '2021-01-01', amount: 1100 },
      ]),
    ).toBeCloseTo(0.1, 2);
  });
  it('no answer when nothing comes back', () => {
    expect(xirr([{ date: '2020-01-01', amount: -1000 }])).toBeNaN();
  });
});

/** flat world: USD 20 Kč, EUR 25 Kč, stock 100 $, every benchmark 10 € (Mon 2. 3. 2026 … ) */
const flat = (trades: Trade[], benchFrom: Record<string, [string, number][]> = {}): PortfolioData => ({
  trades,
  quotes: {},
  history: {
    'USDCZK=X': [['2026-03-02', 20]],
    'EURCZK=X': [['2026-03-02', 25]],
    AAA: [['2026-03-02', 100]],
    'EUNL.DE': [['2026-03-02', 10]],
    'SXR8.DE': [['2026-03-02', 10]],
    'XSX6.DE': [['2026-03-02', 10]],
    ...benchFrom,
  },
});
const buy1 = trade({ symbol: 'AAA', date: '2026-03-02', side: 'buy', quantity: 10, price: 100, fee: 7.95, feeCurrency: 'USD' });

describe('cashFlows', () => {
  it('buys cost amount plus fee, sells bring amount minus fee, in Kč', () => {
    const d = data([
      trade({ symbol: 'AAA', date: '2025-06-02', side: 'buy', quantity: 10, price: 100, fee: 7.95, feeCurrency: 'USD' }),
      trade({ symbol: 'AAA', date: '2026-09-01', side: 'sell', quantity: 5, price: 300, fee: 7.95, feeCurrency: 'USD' }),
    ]);
    expect(cashFlows(d, TODAY)).toEqual([
      { date: '2025-06-02', amount: -20_159 },
      { date: '2026-09-01', amount: 37_301.25 },
    ]);
  });
});

describe('valueSeries', () => {
  it('the benchmarks get the same money on the same day, fee included', () => {
    const pts = valueSeries(flat([buy1]), '2026-03-02', '2026-03-09', 1);
    expect(pts[0]).toMatchObject({ date: '2026-03-02', value: 20_000, invested: 20_159 });
    expect(pts[0]!.msci).toBeCloseTo(20_159, 6);
    expect(pts[0]!.sp500).toBeCloseTo(20_159, 6);
    expect(pts[0]!.europe).toBeCloseTo(20_159, 6);
  });

  it('a benchmark that doubles doubles its line', () => {
    const d = flat([buy1], {
      'EUNL.DE': [
        ['2026-03-02', 10],
        ['2026-03-05', 20],
      ],
    });
    const pts = valueSeries(d, '2026-03-02', '2026-03-06', 1);
    expect(pts.at(-1)!.msci).toBeCloseTo(2 * 20_159, 6);
    expect(pts.at(-1)!.sp500).toBeCloseTo(20_159, 6);
  });

  it('a Saturday buy is priced with Friday’s close and rate', () => {
    const d = flat([trade({ symbol: 'AAA', date: '2026-03-07', side: 'buy', quantity: 1, price: 100 })], {
      'EUNL.DE': [
        ['2026-03-02', 10],
        ['2026-03-06', 8],
        ['2026-03-09', 16],
      ],
    });
    const pts = valueSeries(d, '2026-03-07', '2026-03-09', 1);
    // 2 000 Kč buy 2000 / (8 × 25) = 10 units; Monday close 16 → 4 000 Kč
    expect(pts.at(-1)!.msci).toBeCloseTo(4000, 6);
  });

  it('the last point is always the end day', () => {
    const pts = valueSeries(flat([buy1]), '2026-03-02', '2026-03-12', 7);
    expect(pts.map((p) => p.date)).toEqual(['2026-03-02', '2026-03-09', '2026-03-12']);
  });

  it('a sell larger than the benchmark holding leaves it at 0, never below', () => {
    const d = flat(
      [buy1, trade({ symbol: 'AAA', date: '2026-03-03', side: 'sell', quantity: 10, price: 1000 })],
      {
        AAA: [
          ['2026-03-02', 100],
          ['2026-03-03', 1000],
        ],
      },
    );
    const last = valueSeries(d, '2026-03-02', '2026-03-04', 1).at(-1)!;
    expect(last.msci).toBe(0);
    expect(last.value).toBe(0);
  });

  it('a position without a price counts at cost', () => {
    const d = flat([trade({ symbol: 'ZZZ', date: '2026-03-02', side: 'buy', quantity: 1, price: 50 })]);
    expect(valueSeries(d, '2026-03-02', '2026-03-03', 1).at(-1)!.value).toBe(1000);
  });
});

describe('returns', () => {
  it('vs the market is my value minus the benchmark value', () => {
    const d = flat([buy1], {
      'EUNL.DE': [
        ['2026-03-02', 10],
        ['2026-03-05', 20],
      ],
    });
    const r = returns(d, '2026-03-06', '2026-03-06');
    expect(r.vsMsci).toBeCloseTo(20_000 - 2 * 20_159, 6);
    expect(r.vsSp500).toBeCloseTo(20_000 - 20_159, 6);
    expect(r.msciPa).toBeGreaterThan(0);
  });
});

describe('tradeMarks', () => {
  const rows = (ts: Trade[]) => buildPositions(flat(ts), '2026-12-31', '2026-12-31').open.flatMap((p) => p.trades);
  const pts = valueSeries(flat([buy1]), '2026-03-02', '2026-03-19', 7); // 2. 3., 9. 3., 16. 3., 19. 3.

  it('trades of one week share one mark at the week’s point, in tis. Kč', () => {
    const r = rows([
      trade({ symbol: 'AAA', date: '2026-03-04', side: 'buy', quantity: 1, price: 100 }),
      trade({ symbol: 'AAA', date: '2026-03-06', side: 'buy', quantity: 1, price: 100 }),
    ]);
    const marks = tradeMarks(r, pts);
    expect(marks).toHaveLength(1);
    expect(marks[0]!.x).toBe('2026-03-09');
    expect(marks[0]!.trades).toHaveLength(2);
    expect(marks[0]!.value).toBe(pts[1]!.value / 1000);
  });

  it('trades before the first point are dropped; a trade on the end day gets the last point', () => {
    const r = rows([
      trade({ symbol: 'AAA', date: '2026-02-20', side: 'buy', quantity: 1, price: 100 }),
      trade({ symbol: 'AAA', date: '2026-03-19', side: 'buy', quantity: 1, price: 100 }),
    ]);
    expect(tradeMarks(r, pts).map((m) => m.x)).toEqual(['2026-03-19']);
  });
});

describe('cashFlows with an oversell', () => {
  it('a sell of more than is held brings all its money (free shares, like a spin-off)', () => {
    const d = data([
      trade({ symbol: 'AAA', date: '2026-08-03', side: 'buy', quantity: 5, price: 100 }),
      trade({ symbol: 'AAA', date: '2026-09-01', side: 'sell', quantity: 10, price: 100 }),
    ]);
    expect(cashFlows(d, TODAY)).toEqual([
      { date: '2026-08-03', amount: -12_500 },
      { date: '2026-09-01', amount: 25_000 },
    ]);
  });
});

describe('fractional shares', () => {
  it('0.1 + 0.2 bought, 0.3 sold: closed, no phantom position', () => {
    const out = buildPositions(
      data([
        trade({ symbol: 'AAA', date: '2026-08-03', side: 'buy', quantity: 0.1, price: 100 }),
        trade({ symbol: 'AAA', date: '2026-08-04', side: 'buy', quantity: 0.2, price: 100 }),
        trade({ symbol: 'AAA', date: '2026-09-01', side: 'sell', quantity: 0.3, price: 100 }),
      ]),
      TODAY,
      TODAY,
    );
    expect(out.open).toEqual([]);
    expect(out.closed).toHaveLength(1);
  });
});

describe('the broker’s own exchange rate', () => {
  it('a trade with fxCzk uses it for its Kč amount, cost, fee and cash flow', () => {
    const t = trade({ symbol: 'AAA', date: '2026-08-03', side: 'buy', quantity: 10, price: 100, fee: 8, feeCurrency: 'USD', fxCzk: 26 });
    const d = data([t]);
    const p = buildPositions(d, TODAY, TODAY).open[0]!;
    expect(p.cost).toBe(26_000);
    expect(p.trades[0]!.amountCzk).toBe(26_000);
    expect(p.fees).toBe(208);
    expect(cashFlows(d, TODAY)).toEqual([{ date: '2026-08-03', amount: -26_208 }]);
  });
});

describe('dividends and other cash', () => {
  const cash = (date: string, kind: 'dividend' | 'tax' | 'fee' | 'other', amount: number) => ({
    id: 1,
    source: 'fio-csv' as const,
    broker: 'fio' as const,
    symbol: 'AAA',
    date,
    kind,
    amount,
    currency: 'USD',
  });
  const withCash = () => ({
    ...data([trade({ symbol: 'AAA', date: '2025-06-02', side: 'buy', quantity: 10, price: 100 })]),
    cash: [cash('2025-07-01', 'dividend', 10), cash('2025-07-01', 'tax', -1.5), cash('2026-08-03', 'dividend', 4)],
  });

  it('cash in Kč at the day’s rate, by day', () => {
    expect(cashInCzk(withCash(), TODAY).map((c) => [c.date, c.amountCzk])).toEqual([
      ['2025-07-01', 200],
      ['2025-07-01', -30],
      ['2026-08-03', 100],
    ]);
    expect(cashInCzk(withCash(), '2025-12-31')).toHaveLength(2);
  });

  it('net income of a year', () => {
    expect(incomeInYear(withCash(), 2025)).toBe(170);
    expect(incomeInYear(withCash(), 2026)).toBe(100);
  });

  it('expected income of a year: received, plus last year’s later payments scaled to the shares held now', () => {
    // 10 shares paid 10 − 1.5 USD on 2025-12-15; now 20 shares → 2 × 8.5 USD at today's 25 = 425 Kč still to come
    const d = {
      ...data([...buys]),
      cash: [cash('2025-12-15', 'dividend', 10), cash('2025-12-15', 'tax', -1.5), cash('2026-08-03', 'dividend', 4)],
    };
    expect(expectedIncomeInYear(d, 2026, TODAY)).toBe(100 + 425);
    // a past year: only what came
    expect(expectedIncomeInYear(withCash(), 2025, '2025-12-31')).toBe(170);
  });

  it('expected income: a payment that came early this year isn’t counted twice', () => {
    const d = {
      ...data([...buys]),
      cash: [cash('2025-12-15', 'dividend', 10), cash('2026-12-01', 'dividend', 10)],
    };
    // 2026-12-01 counts as this year's December payment, so nothing is ahead
    expect(expectedIncomeInYear(d, 2026, TODAY)).toBe(250);
  });

  it('dividends add to the total gain', () => {
    const d = withCash();
    const t = portfolioTotals(buildPositions(d, TODAY, TODAY), 270);
    expect(t.income).toBe(270);
    expect(t.gain).toBe(t.unrealized + t.realized - t.fees + 270);
  });

  it('flows with income include dividends, taxes and fees', () => {
    const d = withCash();
    expect(cashFlows(d, TODAY, { income: true }).map((f) => f.amount)).toEqual([-20_000, 200, -30, 100]);
    expect(cashFlows(d, TODAY).map((f) => f.amount)).toEqual([-20_000]);
  });

  it('a dividend taken out is taken out of the benchmark too (same money, same days)', () => {
    const d = flat([buy1]);
    d.cash = [{ ...cash('2026-03-04', 'dividend', 5), symbol: 'AAA' }];
    const pts = valueSeries(d, '2026-03-02', '2026-03-06', 1);
    expect(pts[0]!.income).toBe(0);
    expect(pts.at(-1)!.income).toBe(100);
    // 100 Kč out of the benchmark at 10 € × 25 = 0,4 units of 80,636 bought
    expect(pts.at(-1)!.msci).toBeCloseTo(20_159 - 100, 6);
    const r = returns(d, '2026-03-06', '2026-03-06');
    expect(r.vsMsci).toBeCloseTo(20_000 - (20_159 - 100), 6);
  });

  it('a reinvested dividend is no new money for the benchmark', () => {
    const d = flat([buy1, trade({ symbol: 'AAA', date: '2026-03-04', side: 'buy', quantity: 1, price: 5 })]);
    d.cash = [{ ...cash('2026-03-04', 'dividend', 5), symbol: 'AAA' }];
    // the 100 Kč dividend bought 1 more share for 100 Kč: the benchmark keeps what the first buy gave it
    expect(valueSeries(d, '2026-03-02', '2026-03-06', 1).at(-1)!.msci).toBeCloseTo(20_159, 6);
  });
});

describe('same-day order', () => {
  it('trades of one day go by their time, not by when they were saved', () => {
    const out = buildPositions(
      data([
        // saved newest first, like Trading 212 sends them
        trade({ symbol: 'AAA', date: '2026-08-03', time: '15:30:05', side: 'sell', quantity: 1, price: 100 }),
        trade({ symbol: 'AAA', date: '2026-08-03', time: '09:00:00', side: 'buy', quantity: 10, price: 100 }),
      ]),
      TODAY,
      TODAY,
    );
    expect(out.warnings).toEqual([]);
    expect(out.open[0]!.quantity).toBe(9);
  });
});

describe('currency effect', () => {
  // USDCZK 20 until 2026-06-30, 25 after (see `usd` above); quote AAA 310
  it('splits an open position’s gain into the stock and the currency', () => {
    const p = buildPositions(data([trade({ symbol: 'AAA', date: '2025-06-02', side: 'buy', quantity: 10, price: 100 })]), TODAY, TODAY)
      .open[0]!;
    // stock: (310 − 100) × 10 × 25 = 52 500; currency: 1 000 $ × (25 − 20) = 5 000
    expect(p.stockGain).toBe(52_500);
    expect(p.fxGain).toBe(5_000);
    expect(p.stockGain! + p.fxGain!).toBe(p.gain);
  });

  it('a sell splits its realized gain the same way', () => {
    const out = buildPositions(
      data([
        trade({ symbol: 'AAA', date: '2025-06-02', side: 'buy', quantity: 10, price: 100 }),
        trade({ symbol: 'AAA', date: '2026-09-01', side: 'sell', quantity: 10, price: 300 }),
      ]),
      TODAY,
      TODAY,
    );
    const row = out.closed[0]!.trades[1]!;
    // realized 10 × 300 × 25 − 20 000 = 55 000 = stock (300 − 100) × 10 × 25 = 50 000 + currency 1 000 × 5 = 5 000
    expect(row.realizedCzk).toBe(55_000);
    expect(row.realizedFxCzk).toBe(5_000);
  });

  it('the broker’s margin: its rate against the market rate that day', () => {
    const p = buildPositions(
      data([trade({ symbol: 'AAA', date: '2026-08-03', side: 'buy', quantity: 10, price: 100, fxCzk: 25.75 })]),
      TODAY,
      TODAY,
    ).open[0]!;
    // paid 25,75 where the market was 25: 1 000 $ × 0,75 = 750 Kč
    expect(p.spreadCzk).toBeCloseTo(750, 9);
    expect(p.fxGain).toBeCloseTo(1000 * 25 - 25_750, 9);
  });

  it('Kč positions have no currency effect; totals add up by currency', () => {
    const out = buildPositions(
      data([
        trade({ symbol: 'AAA', date: '2025-06-02', side: 'buy', quantity: 10, price: 100 }),
        trade({ symbol: 'BBB.PR', date: '2026-08-03', side: 'buy', quantity: 3, price: 100 }),
      ]),
      TODAY,
      TODAY,
    );
    expect(out.open.find((p) => p.symbol === 'BBB.PR')!.fxGain).toBe(0);
    const t = portfolioTotals(out);
    expect(t.fxEffect).toBe(5_000);
    expect(t.fxByCurrency).toEqual([{ currency: 'USD', value: 5_000 }]);
    expect(t.spread).toBe(0);
  });
});

describe('Dnes = the change since yesterday, currency included', () => {
  // AAA closes: 4. 12. (Fri) 300; quote 310 → Monday before and after the US open
  it('Monday before the market opens: the stock hasn’t moved today, only the rate', () => {
    const d = data([trade({ symbol: 'AAA', date: '2025-06-02', side: 'buy', quantity: 10, price: 100 })], {
      quotes: { AAA: { symbol: 'AAA', price: 300, previousClose: 290, currency: 'USD', fetchedAt: '' } },
      history: {
        AAA: [['2026-12-04', 300]],
        'USDCZK=X': [
          ['2026-12-04', 25],
          ['2026-12-07', 24],
        ],
      },
    });
    const p = buildPositions(d, TODAY, TODAY).open[0]!;
    // Friday's +10 $ isn't today's; today the dollar fell 1 Kč: 10 × 300 × (24 − 25) = −3 000
    expect(p.dayGain).toBe(-3000);
    expect(p.dayPct).toBeCloseTo(-3000 / 75_000, 10);
  });
  it('during the session: price move and rate move together', () => {
    const d = data([trade({ symbol: 'AAA', date: '2025-06-02', side: 'buy', quantity: 10, price: 100 })], {
      quotes: { AAA: { symbol: 'AAA', price: 310, previousClose: 300, currency: 'USD', fetchedAt: '' } },
      history: {
        AAA: [['2026-12-04', 300]],
        'USDCZK=X': [
          ['2026-12-04', 25],
          ['2026-12-07', 24],
        ],
      },
    });
    expect(buildPositions(d, TODAY, TODAY).open[0]!.dayGain).toBe(10 * 310 * 24 - 10 * 300 * 25);
  });
});

describe('fioImportGuard', () => {
  it('names the rows it counts', () => {
    expect(fioImportGuard({ count: 700, first: '2015-08-01' }, { count: 3, first: '2026-11-01' }, 'dividend, daní a poplatků')).toBe(
      'Soubor má 3 dividend, daní a poplatků od 1. 11. 2026, uloženo je 700 od 1. 8. 2015. Vypadá neúplný (vypršelo přihlášení?). Stáhni export znovu, nebo ho nahraj s --force.',
    );
  });
  it('a file with fewer trades or starting later than what is stored is refused', () => {
    expect(fioImportGuard({ count: 106, first: '2015-07-31' }, { count: 106, first: '2015-07-31' })).toBeNull();
    expect(fioImportGuard({ count: 106, first: '2015-07-31' }, { count: 107, first: '2015-07-31' })).toBeNull();
    expect(fioImportGuard({ count: 0, first: undefined }, { count: 5, first: '2024-01-01' })).toBeNull();
    expect(fioImportGuard({ count: 106, first: '2015-07-31' }, { count: 40, first: '2022-01-03' })).toBe(
      'Soubor má 40 obchodů od 3. 1. 2022, uloženo je 106 od 31. 7. 2015. Vypadá neúplný (vypršelo přihlášení?). Stáhni export znovu, nebo ho nahraj s --force.',
    );
  });
});

describe('periodChange', () => {
  const pt = (date: string, value: number, invested: number) => ({ date, value, msci: value, sp500: value, europe: value, invested, income: 0 });
  it('no money in or out: the plain change', () => {
    const r = periodChange([pt('2026-01-01', 1000, 1000), pt('2026-12-31', 1100, 1000)], [], 'value');
    expect(r.abs).toBe(100);
    expect(r.pct).toBeCloseTo(0.1, 12);
  });
  it('money put in during the period is not profit; it counts for the part of the period it was in', () => {
    // 1 000 at the start, 1 000 more at mid-year, 2 150 at the end: 150 gained on 1 000 + ½ × 1 000
    const r = periodChange(
      [pt('2026-01-01', 1000, 1000), pt('2026-07-02', 2000, 2000), pt('2026-12-31', 2150, 2000)],
      [{ date: '2026-07-02', amount: -1000 }],
      'value',
    );
    expect(r.abs).toBe(150);
    expect(r.pct).toBeCloseTo(150 / (1000 + 1000 * (182 / 364)), 9);
  });
  it('flows on the start day are already in the start value', () => {
    const r = periodChange([pt('2026-01-01', 1000, 1000), pt('2026-12-31', 1100, 1000)], [{ date: '2026-01-01', amount: -1000 }], 'value');
    expect(r.abs).toBe(100);
  });
  it('nothing held and nothing put in: no percentage', () => {
    expect(periodChange([pt('2026-01-01', 0, 0), pt('2026-12-31', 0, 0)], [], 'value').pct).toBeNaN();
  });
});

describe('seriesStart', () => {
  it('a period reaching back to the first trade starts the day before it, at zero', () => {
    expect(seriesStart('2015-01-01', '2015-07-31')).toBe('2015-07-30');
    expect(seriesStart('2015-07-31', '2015-07-31')).toBe('2015-07-30');
    expect(seriesStart('2026-09-07', '2015-07-31')).toBe('2026-09-07');
  });
  it('over the whole history the chart’s change equals the total gain', () => {
    // bought at 100 $ + 8 $ fee at 25,75 Kč/$ (market 25); closes 110 that day
    const d = data(
      [trade({ symbol: 'AAA', date: '2026-08-03', side: 'buy', quantity: 10, price: 100, fee: 8, feeCurrency: 'USD', fxCzk: 25.75 })],
      { quotes: {}, history: { 'USDCZK=X': usd, AAA: [['2026-08-03', 110]] } },
    );
    const pts = valueSeries(d, seriesStart('2026-08-03', '2026-08-03'), TODAY, 7);
    const total = portfolioTotals(buildPositions(d, TODAY, TODAY)).gain;
    expect(periodChange(pts, cashFlows(d, TODAY, { income: true }), 'value').abs).toBeCloseTo(total, 6);
  });
});

describe('lotChange', () => {
  // a position of 10 shares worth 2 000 Kč now, +100 Kč today
  // (8 US$ a share now, 7.6 yesterday)
  const pos = { quantity: 10, value: 2000, dayGain: 100, dayPct: 0.0526, price: 8, previousClose: 7.6 };
  const row = (t: Partial<Parameters<typeof lotChange>[0]>) =>
    ({ side: 'buy', date: '2026-01-05', quantity: 4, price: 6, amountCzk: 600, feeCzk: 20, ...t }) as Parameters<
      typeof lotChange
    >[0];

  it('a purchase: its share of today\'s move, and what it gained since (fees count as cost)', () => {
    const c = lotChange(row({}), pos, '2026-12-07')!;
    expect(c.day.abs).toBeCloseTo(40);
    expect(c.day.pct).toBeCloseTo(0.0526);
    // 4 × 200 Kč = 800 now, cost 600 + 20
    expect(c.total.abs).toBeCloseTo(180);
    expect(c.total.pct).toBeCloseTo(180 / 620);
    // in the stock's currency: 4 × (8 − 7.6) today, 4 × (8 − 6) since
    expect(c.day.ccy).toBeCloseTo(1.6);
    expect(c.total.ccy).toBeCloseTo(8);
  });
  it('bought today: the day\'s change is the change since buying', () => {
    const c = lotChange(row({ date: '2026-12-07' }), pos, '2026-12-07')!;
    expect(c.day.abs).toBeCloseTo(180);
    expect(c.day.pct).toBeCloseTo(180 / 620);
    expect(c.day.ccy).toBeCloseTo(8);
  });
  it('a sale, or a position without a price, has none', () => {
    expect(lotChange(row({ side: 'sell' }), pos, '2026-12-07')).toBeUndefined();
    expect(lotChange(row({}), { ...pos, value: undefined }, '2026-12-07')).toBeUndefined();
  });
  it('shares got for free (a spin-off): no %', () => {
    const c = lotChange(row({ amountCzk: 0, feeCzk: 0 }), pos, '2026-12-07')!;
    expect(c.total.abs).toBeCloseTo(800);
    expect(c.total.pct).toBeNaN();
  });
});

describe('heldText', () => {
  it('years and months, whole calendar months only', () => {
    expect(heldText('2020-03-15', '2022-06-15')).toBe('2 r 3 měs.');
    expect(heldText('2020-03-15', '2022-06-14')).toBe('2 r 2 měs.');
    expect(heldText('2020-03-15', '2021-03-15')).toBe('1 r');
    expect(heldText('2024-01-31', '2024-03-01')).toBe('1 měs.');
  });
  it('days under a month', () => {
    expect(heldText('2024-05-01', '2024-05-20')).toBe('19 d');
    expect(heldText('2024-05-01', '2024-05-01')).toBe('0 d');
  });
});

describe('daysText', () => {
  it('months and years from days, days under a month', () => {
    expect(daysText(12)).toBe('12 d');
    expect(daysText(31)).toBe('1 měs.');
    expect(daysText(366)).toBe('1 r');
    expect(daysText(800)).toBe('2 r 2 měs.');
  });
});

describe('averageHold', () => {
  const pos = (dates: [string, 'buy' | 'sell'][]) =>
    ({ trades: dates.map(([date, side]) => ({ date, side })) }) as unknown as Parameters<typeof averageHold>[0]['open'][number];
  it('closed from the first buy to the last sale, open up to the day shown', () => {
    const r = averageHold(
      {
        closed: [
          pos([['2020-01-01', 'buy'], ['2020-01-11', 'sell']]),
          pos([['2020-01-01', 'buy'], ['2020-01-05', 'buy'], ['2020-01-31', 'sell']]),
        ],
        open: [pos([['2024-01-01', 'buy']]), pos([['2024-01-21', 'buy']])],
      },
      '2024-01-31',
    );
    expect(r.closed).toBe(20); // (10 + 30) / 2
    expect(r.open).toBe(20); // (30 + 10) / 2
  });
  it('nothing to average', () => {
    expect(averageHold({ closed: [], open: [] }, '2024-01-01')).toEqual({ closed: undefined, open: undefined });
  });
});

describe('movers', () => {
  const p = (symbol: string, gain?: number) => ({ symbol, gain }) as unknown as Parameters<typeof movers>[0][number];
  it('the biggest gains and the biggest losses, biggest first', () => {
    const r = movers([p('A', 10), p('B', -5), p('C', 30), p('D', -50), p('E', 20), p('F', 5), p('G', -1), p('H', -2)]);
    expect(r.best.map((x) => x.symbol)).toEqual(['C', 'E', 'A']);
    expect(r.worst.map((x) => x.symbol)).toEqual(['D', 'B', 'H']);
  });
  it('no price, no list; nothing at zero', () => {
    const r = movers([p('A', 10), p('B'), p('C', 0), p('D', Number.NaN)]);
    expect(r.best.map((x) => x.symbol)).toEqual(['A']);
    expect(r.worst).toEqual([]);
  });
});

describe('incomeByPosition', () => {
  it('dividends, tax and other cash per holding, in Kč at each day\'s rate', () => {
    const d = data([], {
      cash: [
        { id: 1, source: 'fio-csv', broker: 'fio', symbol: 'AAA', date: '2026-03-01', kind: 'dividend', amount: 10, currency: 'CZK' },
        { id: 2, source: 'fio-csv', broker: 'fio', symbol: 'AAA', date: '2026-03-01', kind: 'tax', amount: -1.5, currency: 'CZK' },
        { id: 3, source: 'fio-csv', broker: 'fio', symbol: 'AAA', date: '2026-04-01', kind: 'fee', amount: -0.5, currency: 'CZK' },
        { id: 4, source: 't212', broker: 't212', symbol: 'AAA', date: '2026-03-01', kind: 'dividend', amount: 4, currency: 'CZK' },
        { id: 5, source: 'fio-csv', broker: 'fio', symbol: '', date: '2026-03-01', kind: 'fee', amount: -9, currency: 'CZK' },
        { id: 6, source: 'fio-csv', broker: 'fio', symbol: 'AAA', date: '2027-01-01', kind: 'dividend', amount: 99, currency: 'CZK' },
      ],
    });
    const m = incomeByPosition(d, '2026-12-31');
    expect(m.get('AAA|fio')).toEqual({ dividends: 10, tax: -1.5, other: -0.5, net: 8 });
    expect(m.get('AAA|t212')?.net).toBe(4);
    expect(m.size).toBe(2); // the account fee has no holding; the 2027 dividend is after asOf
  });
});
