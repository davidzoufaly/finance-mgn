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
  addedAt: '2026-12-01',
  doneAt: null,
  donePrice: null,
  doneCurrency: null,
  ...over,
});

const pos = (symbol: string, broker: Position['broker'], quantity: number, value: number) =>
  ({ key: `${symbol}|${broker}`, symbol, broker, quantity, value }) as Position;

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
