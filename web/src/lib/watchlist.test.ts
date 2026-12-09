import { describe, expect, it } from 'vitest';
import type { PortfolioData, Quote, WatchItem } from '../../shared/types';
import type { Position } from './portfolio';
import { defaultAction, parseYahooSymbol, watchlistView, watchRows } from './watchlist';

describe('parseYahooSymbol', () => {
  it.each([
    ['https://finance.yahoo.com/quote/META/', 'META'],
    ['https://uk.finance.yahoo.com/quote/BMW.DE?p=BMW.DE', 'BMW.DE'],
    ['https://finance.yahoo.com/quote/SU.PA/news/', 'SU.PA'],
    ['https://finance.yahoo.com/quote/%5EGSPC/', '^GSPC'],
    ['  meta ', 'META'],
  ])('reads %s as %s', (input, symbol) => {
    expect(parseYahooSymbol(input)).toBe(symbol);
  });

  it.each([['https://google.com/quote/META'], ['hello world'], [''], ['https://finance.yahoo.com/']])(
    'refuses %s',
    (input) => {
      expect(parseYahooSymbol(input)).toBeNull();
    },
  );
});

describe('defaultAction', () => {
  it('accumulates what is held and buys what is not', () => {
    expect(defaultAction(true)).toBe('accumulate');
    expect(defaultAction(false)).toBe('buy');
  });
});

const item = (id: number, symbol: string, over: Partial<WatchItem> = {}): WatchItem => ({
  id,
  symbol,
  action: 'buy',
  note: '',
  active: true,
  position: id,
  targetPrice: null,
  addedAt: '2026-12-01',
  doneAt: null,
  donePrice: null,
  doneCurrency: null,
  ...over,
});

const pos = (symbol: string, broker: Position['broker'], quantity: number, value: number, avgPrice = 100) =>
  ({ key: `${symbol}|${broker}`, symbol, broker, quantity, value, avgPrice, currency: 'USD' }) as Position;

const quote = (symbol: string, price: number, previousClose: number): Quote => ({
  symbol,
  price,
  previousClose,
  currency: 'USD',
  fetchedAt: '2026-12-08T10:00:00Z',
});

describe('watchRows', () => {
  it('sums a symbol held at two brokers into one holding', () => {
    const { active } = watchRows(
      [item(1, 'NVDA')],
      [pos('NVDA', 'fio', 10, 1000), pos('NVDA', 't212', 5, 500)],
      {},
      {},
    );
    expect(active[0]?.heldQty).toBe(15);
    expect(active[0]?.heldValue).toBe(1500);
  });

  it("adds up the value in the stock's own currency over both brokers", () => {
    const { active } = watchRows(
      [item(1, 'NVDA')],
      [
        { ...pos('NVDA', 'fio', 10, 22_000), valueCcy: 1000 } as Position,
        { ...pos('NVDA', 't212', 5, 11_000), valueCcy: 500 } as Position,
      ],
      {},
      {},
    );
    expect(active[0]?.heldValueCcy).toBe(1500);
  });

  it('averages the buy price over both brokers, weighted by shares', () => {
    const { active } = watchRows(
      [item(1, 'NVDA')],
      [pos('NVDA', 'fio', 10, 1000, 100), pos('NVDA', 't212', 30, 3000, 140)],
      {},
      {},
    );
    expect(active[0]?.heldAvg).toBe(130);
    expect(active[0]?.heldCurrency).toBe('USD');
  });

  it('adds up the gain over both brokers and lists the buys and sells, oldest first', () => {
    const fio = {
      ...pos('NVDA', 'fio', 10, 1500, 100),
      cost: 1000,
      gain: 500,
      trades: [
        { side: 'buy', date: '2025-08-14' },
        { side: 'sell', date: '2025-09-01' },
      ],
    } as Position;
    const t212 = {
      ...pos('NVDA', 't212', 5, 600, 100),
      cost: 500,
      gain: 100,
      trades: [{ side: 'buy', date: '2025-03-02' }],
    } as Position;
    const { active } = watchRows([item(1, 'NVDA')], [fio, t212], {}, {});
    expect(active[0]?.heldGain).toBe(600);
    expect(active[0]?.heldGainPct).toBeCloseTo(0.4);
    expect(active[0]?.buys).toEqual(['2025-03-02', '2025-08-14']);
    expect(active[0]?.sells).toEqual(['2025-09-01']);
  });

  it("compares today's price with the average buy price of what is held", () => {
    const { active } = watchRows(
      [item(1, 'NVDA'), item(2, 'ASML')],
      [pos('NVDA', 'fio', 10, 1000, 100)],
      { NVDA: quote('NVDA', 125, 120), ASML: quote('ASML', 700, 690) },
      {},
    );
    expect(active[0]?.vsAvg).toBeCloseTo(0.25);
    expect(active[1]?.vsAvg).toBeUndefined();
  });

  it('has no average price when nothing is held', () => {
    const { active } = watchRows([item(1, 'ASML')], [], {}, {});
    expect(active[0]?.heldAvg).toBeUndefined();
  });

  it('warns about reducing a stock that is not held', () => {
    const { active } = watchRows([item(1, 'ASML', { action: 'reduce' })], [], {}, {});
    expect(active[0]?.heldQty).toBe(0);
    expect(active[0]?.heldValue).toBeUndefined();
    expect(active[0]?.warn).toBe(true);
  });

  it('does not warn about buying a stock that is not held', () => {
    const { active } = watchRows([item(1, 'ASML')], [], {}, {});
    expect(active[0]?.warn).toBe(false);
  });

  it('fills in price, day change, name and sector', () => {
    const { active } = watchRows(
      [item(1, 'META')],
      [],
      { META: quote('META', 110, 100) },
      { META: { name: 'Meta Platforms', kind: 'stock', sector: 'Communication Services' } },
    );
    expect(active[0]).toMatchObject({
      price: 110,
      currency: 'USD',
      name: 'Meta Platforms',
      sector: 'Communication Services',
    });
    expect(active[0]?.dayChange).toBeCloseTo(0.1);
  });

  it('leaves day change out when the previous close is unknown', () => {
    const { active } = watchRows([item(1, 'META')], [], { META: quote('META', 110, Number.NaN) }, {});
    expect(active[0]?.price).toBe(110);
    expect(active[0]?.dayChange).toBeUndefined();
  });

  it('leaves price out when there is no quote yet', () => {
    const { active } = watchRows([item(1, 'META')], [], {}, {});
    expect(active[0]?.price).toBeUndefined();
    expect(active[0]?.dayChange).toBeUndefined();
  });

  it('orders the active list by priority, the lowest position first', () => {
    const { active } = watchRows(
      [item(1, 'META', { position: 3 }), item(2, 'ASML', { position: 1 }), item(3, 'NVDA', { position: 2 })],
      [],
      {},
      {},
    );
    expect(active.map((r) => r.item.symbol)).toEqual(['ASML', 'NVDA', 'META']);
  });

  it('splits items into active, passive and done, newest done first', () => {
    const r = watchRows(
      [
        item(1, 'A'),
        item(2, 'B', { active: false }),
        item(3, 'C', { doneAt: '2026-11-01' }),
        item(4, 'D', { doneAt: '2026-12-05' }),
        item(5, 'E'),
      ],
      [],
      {},
      {},
    );
    expect(r.active.map((x) => x.item.symbol)).toEqual(['A', 'E']);
    expect(r.passive.map((x) => x.item.symbol)).toEqual(['B']);
    expect(r.done.map((x) => x.item.symbol)).toEqual(['D', 'C']);
  });
});

describe('watchlistView', () => {
  it("counts what is held today, whatever year the page shows", () => {
    // bought this year: a past year's view of the portfolio would say "Nedržím"
    const data: PortfolioData = {
      trades: [
        {
          id: 1,
          source: 'fio-csv',
          broker: 'fio',
          symbol: 'NVDA',
          date: '2026-03-02',
          side: 'buy',
          quantity: 10,
          price: 100,
          currency: 'USD',
          fee: 0,
          feeCurrency: '',
          feeEstimated: false,
        },
      ],
      quotes: { NVDA: quote('NVDA', 130, 125), 'USDCZK=X': quote('USDCZK=X', 23, 23) },
      history: { 'USDCZK=X': [['2026-03-02', 23]], NVDA: [['2026-03-02', 100]] },
      watchlist: [item(1, 'NVDA', { action: 'reduce' })],
    };
    const { active } = watchlistView(data, '2026-12-08');
    expect(active[0]?.heldQty).toBe(10);
    expect(active[0]?.warn).toBe(false);
  });
});
