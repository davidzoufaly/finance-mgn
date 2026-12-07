import { describe, expect, it } from 'vitest';
import { fillsToTrades, guessYahooSymbol, pickYahooSymbol, t212Error } from './t212';

describe('guessYahooSymbol', () => {
  it('reads the exchange from the T212 ticker', () => {
    expect(guessYahooSymbol('AAPL_US_EQ')).toBe('AAPL');
    expect(guessYahooSymbol('VWCEd_EQ')).toBe('VWCE.DE');
    expect(guessYahooSymbol('EWGl_EQ')).toBe('EWG.L');
    expect(guessYahooSymbol('XYZ_EQ')).toBeNull();
  });
});

describe('pickYahooSymbol', () => {
  it('takes the candidate in the instrument currency, the guess first', () => {
    expect(
      pickYahooSymbol('VWCEd_EQ', 'EUR', [
        { symbol: 'VWRA.L', currency: 'USD' },
        { symbol: 'VWCE.DE', currency: 'EUR' },
      ]),
    ).toBe('VWCE.DE');
    expect(
      pickYahooSymbol('VWCEd_EQ', 'EUR', [
        { symbol: 'VWCE.F', currency: 'EUR' },
        { symbol: 'VWCE.DE', currency: 'EUR' },
      ]),
    ).toBe('VWCE.DE');
  });
  it('none in the right currency: no pick', () => {
    expect(pickYahooSymbol('ABCd_EQ', 'EUR', [{ symbol: 'ABC.L', currency: 'GBP' }])).toBeNull();
  });
});

describe('t212Error', () => {
  it('explains what went wrong', () => {
    expect(t212Error(401, '')).toBe('Trading 212 odmítl klíč (zkontroluj T212_API_KEY a T212_API_SECRET).');
    expect(t212Error(403, '{"code":"Scope( history:orders ) missing for API key"}')).toBe('Klíči chybí oprávnění „history:orders“.');
    expect(t212Error(429, '')).toBe('Trading 212 omezuje počet dotazů, zkus to za minutu.');
    expect(t212Error(500, '')).toBe('Trading 212: HTTP 500');
  });
});

describe('fillsToTrades', () => {
  const item = (over: { status?: string; side?: string; filledAt?: string; taxes?: unknown[]; id?: number }) => ({
    order: {
      id: 1,
      ticker: 'VWCEd_EQ',
      instrument: { ticker: 'VWCEd_EQ', currency: 'EUR', isin: 'IE00BK5BQT80', name: 'Vanguard FTSE All-World' },
      side: over.side ?? 'BUY',
      status: over.status ?? 'FILLED',
    },
    fill: {
      id: over.id ?? 77,
      filledAt: over.filledAt ?? '2026-03-20T09:15:00Z',
      price: 130.5,
      quantity: 2.5,
      walletImpact: { currency: 'CZK', taxes: over.taxes ?? [] },
    },
  });

  it('a filled buy becomes a trade in the instrument currency, keyed by fill id', () => {
    const [t] = fillsToTrades([
      item({
        taxes: [
          { name: 'CURRENCY_CONVERSION_FEE', quantity: 12.5, currency: 'CZK' },
          { name: 'TRANSACTION_FEE', quantity: 1.5, currency: 'CZK' },
        ],
      }),
    ]);
    expect(t).toEqual({
      source: 't212',
      broker: 't212',
      symbol: 'VWCEd_EQ',
      date: '2026-03-20',
      side: 'buy',
      quantity: 2.5,
      price: 130.5,
      currency: 'EUR',
      fee: 14,
      feeCurrency: 'CZK',
      feeEstimated: false,
      externalKey: 'fill:77',
    });
  });

  it('sells, cancelled orders and the Prague calendar day', () => {
    const out = fillsToTrades([
      item({ side: 'SELL', id: 1 }),
      item({ status: 'CANCELLED', id: 2 }),
      item({ filledAt: '2026-03-31T22:30:00Z', id: 3 }),
      { order: { id: 9, status: 'CANCELLED' } },
    ]);
    expect(out.map((t) => [t.externalKey, t.side, t.date])).toEqual([
      ['fill:1', 'sell', '2026-03-20'],
      ['fill:3', 'buy', '2026-04-01'],
    ]);
  });
});
