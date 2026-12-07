import { describe, expect, it } from 'vitest';
import type { Trade } from '../../shared/types.ts';
import { applyMapping, dividendsToCash, fillsToTrades, guessYahooSymbol, pickYahooSymbol, reconcile, t212Error } from './t212';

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
      time: '10:15:00',
    });
  });

  it('sells, cancelled orders and the Prague calendar day', () => {
    const out = fillsToTrades([
      item({ side: 'SELL', id: 1 }),
      item({ status: 'CANCELLED', id: 2 }),
      item({ filledAt: '2026-03-31T22:30:00Z', id: 3 }),
      { order: { id: 9, status: 'CANCELLED' } },
    ]);
    expect(out.map((t) => [t.externalKey, t.side, t.date, t.time])).toEqual([
      ['fill:1', 'sell', '2026-03-20', '10:15:00'],
      ['fill:3', 'buy', '2026-04-01', '00:30:00'],
    ]);
  });
});

const t212Trade = (symbol: string, quantity: number): Trade => ({
  id: 1,
  source: 't212',
  broker: 't212',
  symbol,
  date: '2026-03-20',
  side: 'buy',
  quantity,
  price: 100,
  currency: 'EUR',
  fee: 0,
  feeCurrency: '',
  feeEstimated: false,
});

describe('applyMapping', () => {
  it('T212 trades get their Yahoo symbol; unmapped tickers are listed', () => {
    const fio: Trade = { ...t212Trade('GOOG', 1), source: 'fio-csv', broker: 'fio' };
    const r = applyMapping(
      [t212Trade('VWCEd_EQ', 1), t212Trade('ABCd_EQ', 1), fio],
      [
        { ticker: 'VWCEd_EQ', yahoo: 'VWCE.DE' },
        { ticker: 'ABCd_EQ', yahoo: null },
      ],
    );
    expect(r.trades.map((t) => t.symbol)).toEqual(['VWCE.DE', 'ABCd_EQ', 'GOOG']);
    expect(r.unmapped).toEqual(['ABCd_EQ']);
  });
});

describe('reconcile', () => {
  const inst = [{ ticker: 'VWCEd_EQ', name: 'Vanguard FTSE All-World', yahoo: 'VWCE.DE' }];
  it('warns when T212 holds a different quantity than the trades add up to', () => {
    expect(reconcile([{ symbol: 'VWCE.DE', broker: 't212', quantity: 10 }], [{ ticker: 'VWCEd_EQ', quantity: 12 }], inst)).toEqual([
      'Vanguard FTSE All-World: Trading 212 drží 12 ks, z obchodů vychází 10 ks',
    ]);
  });
  it('quiet when they agree (within rounding) and for Fio positions', () => {
    expect(
      reconcile(
        [
          { symbol: 'VWCE.DE', broker: 't212', quantity: 12.0000001 },
          { symbol: 'GOOG', broker: 'fio', quantity: 3 },
        ],
        [{ ticker: 'VWCEd_EQ', quantity: 12 }],
        inst,
      ),
    ).toEqual([]);
  });
});

describe('fillsToTrades in pence', () => {
  it('a GBX (pence) fill becomes pounds', () => {
    const [t] = fillsToTrades([
      {
        order: { id: 5, ticker: 'EWGl_EQ', instrument: { ticker: 'EWGl_EQ', currency: 'GBX' }, side: 'BUY', status: 'FILLED' },
        fill: { id: 5, filledAt: '2026-11-05T10:00:00Z', price: 103.2, quantity: 1029, walletImpact: { taxes: [] } },
      },
    ]);
    expect(t).toMatchObject({ symbol: 'EWGl_EQ', price: 1.032, currency: 'GBP', fee: 0, feeCurrency: '' });
  });
});

describe('t212Error without a scope in the body', () => {
  it('names the permission from the endpoint', () => {
    expect(t212Error(403, 'Forbidden', '/equity/history/orders?limit=50')).toBe('Klíči chybí oprávnění „history:orders“.');
    expect(t212Error(403, '', '/equity/account/summary')).toBe('Klíči chybí oprávnění „account“.');
    expect(t212Error(403, '', '/equity/positions')).toBe('Klíči chybí oprávnění „portfolio“.');
  });
});

describe('reconcile both ways', () => {
  it('warns about a holding the trades show but Trading 212 no longer has', () => {
    expect(
      reconcile(
        [{ symbol: 'VWCE.DE', broker: 't212', quantity: 4 }],
        [],
        [{ ticker: 'VWCEd_EQ', name: 'Vanguard FTSE All-World', yahoo: 'VWCE.DE' }],
      ),
    ).toEqual(['Vanguard FTSE All-World: Trading 212 drží 0 ks, z obchodů vychází 4 ks']);
  });
});

describe('dividendsToCash', () => {
  it('a T212 dividend becomes cash in the account currency, keyed by its reference', () => {
    const out = dividendsToCash([
      { ticker: 'VUSAl_EQ', amount: 85.4, currency: 'CZK', paidOn: '2026-03-31T22:30:00Z', reference: 'R1', type: 'ORDINARY' },
      { ticker: 'VWRLl_EQ', amount: 12.1, currency: 'CZK', paidOn: '2026-06-20T08:00:00Z', type: 'DIVIDEND' },
      { ticker: '', amount: 3, currency: 'CZK', paidOn: '2026-06-20T08:00:00Z', reference: 'R3', type: 'INTEREST' },
      { ticker: 'X', amount: 0, currency: 'CZK', paidOn: '2026-06-20T08:00:00Z', reference: 'R4' },
    ]);
    expect(out).toEqual([
      { source: 't212', broker: 't212', symbol: 'VUSAl_EQ', date: '2026-04-01', kind: 'dividend', amount: 85.4, currency: 'CZK', externalKey: 'div:R1' },
      {
        source: 't212',
        broker: 't212',
        symbol: 'VWRLl_EQ',
        date: '2026-06-20',
        kind: 'dividend',
        amount: 12.1,
        currency: 'CZK',
        externalKey: 'div:VWRLl_EQ:2026-06-20T08:00:00Z:12.1',
      },
      { source: 't212', broker: 't212', symbol: '', date: '2026-06-20', kind: 'other', amount: 3, currency: 'CZK', externalKey: 'div:R3' },
    ]);
  });
});
