import { describe, expect, it } from 'vitest';
import { csvToTrades, currencyFromSuffix, estimateFioFee, importMessage, parseYahooCsv } from './yahooCsv';

const HEADER =
  'Symbol,Current Price,Date,Time,Change,Open,High,Low,Volume,Trade Date,Purchase Price,Quantity,Commission,High Limit,Low Limit,Comment,Transaction Type';
const row = (symbol: string, tradeDate: string, price: string, qty: string, commission: string, type: string) =>
  `${symbol},1.0,2026/12/07,10:58 GMT,0.1,1.0,1.0,1.0,100,${tradeDate},${price},${qty},${commission},,,,${type}`;
const csv = (...rows: string[]) => [HEADER, ...rows].join('\r\n');

describe('parseYahooCsv', () => {
  it('reads a buy', () => {
    const r = parseYahooCsv(csv(row('EWG.L', '20261105', '103.2', '1029.0', '', 'BUY')));
    expect(r.trades).toEqual([
      { symbol: 'EWG.L', date: '2026-11-05', side: 'buy', quantity: 1029, price: 103.2, commission: null },
    ]);
  });

  it('reads sells and commissions; 0.0 counts as no commission', () => {
    const r = parseYahooCsv(
      csv(row('AAPL', '20261204', '347.8', '6.0', '0.0', 'SELL'), row('MSFT', '20230320', '275.0', '4.0', '4.5', 'BUY')),
    );
    expect(r.trades[0]).toMatchObject({ side: 'sell', commission: null });
    expect(r.trades[1]).toMatchObject({ side: 'buy', commission: 4.5 });
  });

  it('rows without a trade are the watchlist', () => {
    const r = parseYahooCsv(csv('TSLA,410.65,2026/12/04,16:00 EST,-14.1,420.1,424.5,408.3,31365757,,,,,,,,'));
    expect(r.trades).toEqual([]);
    expect(r.watchlist).toEqual(['TSLA']);
  });

  it('finds the columns by name, in any order', () => {
    const text = 'Transaction Type,Quantity,Symbol,Purchase Price,Trade Date\nBUY,3,V,167,20200326\n';
    expect(parseYahooCsv(text).trades).toEqual([
      { symbol: 'V', date: '2020-03-26', side: 'buy', quantity: 3, price: 167, commission: null },
    ]);
  });
});

describe('estimateFioFee', () => {
  it('Prague: 0,35 %, at least 40 Kč, at most 1 190 Kč', () => {
    expect(estimateFioFee('CSG.PR', 139, 217)).toEqual({ fee: 105.57, currency: 'CZK' });
    expect(estimateFioFee('CSG.PR', 1, 100)).toEqual({ fee: 40, currency: 'CZK' });
    expect(estimateFioFee('CSG.PR', 10000, 100)).toEqual({ fee: 1190, currency: 'CZK' });
  });
  it('USA: $7,95 up to 100 shares, $9,95 above', () => {
    expect(estimateFioFee('NVDA', 15, 139.5)).toEqual({ fee: 7.95, currency: 'USD' });
    expect(estimateFioFee('NVDA', 100, 10)).toEqual({ fee: 7.95, currency: 'USD' });
    expect(estimateFioFee('NVDA', 101, 10)).toEqual({ fee: 9.95, currency: 'USD' });
    expect(estimateFioFee('BRK-B', 5, 250)).toEqual({ fee: 7.95, currency: 'USD' });
  });
  it('Xetra: €3,95 / €4,95 / 0,15 % at least €6,95', () => {
    expect(estimateFioFee('BMW.DE', 13, 78.3)).toEqual({ fee: 3.95, currency: 'EUR' });
    expect(estimateFioFee('BMW.DE', 30, 78.3)).toEqual({ fee: 4.95, currency: 'EUR' });
    expect(estimateFioFee('BMW.DE', 100, 78.3)).toEqual({ fee: 11.75, currency: 'EUR' });
    expect(estimateFioFee('BMW.DE', 40, 78)).toEqual({ fee: 6.95, currency: 'EUR' });
  });
  it('other markets: no estimate', () => {
    expect(estimateFioFee('EWG.L', 10, 1)).toEqual({ fee: 0, currency: '' });
  });
});

describe('currencyFromSuffix', () => {
  it('guesses the currency from the exchange suffix', () => {
    expect(currencyFromSuffix('CSG.PR')).toEqual({ currency: 'CZK', priceDivisor: 1 });
    expect(currencyFromSuffix('BMW.DE')).toEqual({ currency: 'EUR', priceDivisor: 1 });
    expect(currencyFromSuffix('EWG.L')).toEqual({ currency: 'GBP', priceDivisor: 100 });
    expect(currencyFromSuffix('GOOG')).toEqual({ currency: 'USD', priceDivisor: 1 });
    expect(currencyFromSuffix('BRK-B')).toEqual({ currency: 'USD', priceDivisor: 1 });
    expect(currencyFromSuffix('X.AS')).toEqual({ currency: '', priceDivisor: 1 });
  });
});

describe('csvToTrades', () => {
  it('converts pence with the known divisor', () => {
    const r = csvToTrades(csv(row('X.L', '20261105', '103.2', '10', '', 'BUY')), { 'X.L': { currency: 'GBP', priceDivisor: 100 } }, []);
    expect(r.trades[0]).toMatchObject({ symbol: 'X.L', price: 1.032, currency: 'GBP' });
  });

  it('falls back to the suffix when the symbol is not known', () => {
    const r = csvToTrades(csv(row('ABC.PR', '20261120', '217', '139', '', 'BUY')), {}, []);
    expect(r.trades[0]).toMatchObject({
      symbol: 'ABC.PR',
      currency: 'CZK',
      fee: 105.57,
      feeCurrency: 'CZK',
      feeEstimated: true,
      broker: 'fio',
      source: 'yahoo-csv',
    });
  });

  it('skips listed symbols and reports them once', () => {
    const r = csvToTrades(
      csv(
        row('EWG.L', '20261105', '103.2', '1029', '', 'BUY'),
        row('EWG.L', '20261106', '103.2', '1', '', 'BUY'),
        row('GOOG', '20251110', '287', '13', '0.0', 'BUY'),
        'CE,1,2026/12/04,16:00 EST,0,1,1,1,1,,,,,,,,',
      ),
      {},
      ['EWG.L'],
    );
    expect(r.trades.map((t) => t.symbol)).toEqual(['GOOG']);
    expect(r.summary).toEqual({ imported: 1, watchlist: 1, skipped: ['EWG.L'] });
  });

  it('a 0.0 or blank commission is estimated; a real one is kept', () => {
    const r = csvToTrades(
      csv(row('GOOG', '20251110', '287', '13', '0.0', 'BUY'), row('MSFT', '20210308', '230', '5', '', 'BUY'), row('V', '20200326', '167', '5', '6.5', 'BUY')),
      {},
      [],
    );
    expect(r.trades.map((t) => [t.fee, t.feeEstimated])).toEqual([
      [7.95, true],
      [7.95, true],
      [6.5, false],
    ]);
  });

  it('rejects a file that is not a Yahoo portfolio export', () => {
    expect(() => csvToTrades('Symbol,Trade Date,Purchase Price,Transaction Type\nX,20200101,1,BUY', {}, [])).toThrow(
      'Soubor není export portfolia z Yahoo.',
    );
  });

  it('rejects a file with no trades', () => {
    expect(() => csvToTrades(csv('TSLA,1,2026/12/04,16:00 EST,0,1,1,1,1,,,,,,,,'), {}, [])).toThrow('V souboru nejsou žádné obchody.');
  });
});

describe('csvToTrades with only skipped symbols', () => {
  it('rejects the file instead of wiping every stored trade', () => {
    expect(() => csvToTrades(csv(row('EWG.L', '20261105', '103.2', '1029', '', 'BUY')), {}, ['EWG.L'])).toThrow(
      'V souboru nejsou žádné obchody.',
    );
  });
});

describe('importMessage', () => {
  it('names skipped, unknown and unreachable symbols', () => {
    expect(importMessage({ imported: 57, watchlist: 3, skipped: ['EWG.L'], unknown: ['XYZ'], failed: ['GOOG', 'V'] })).toBe(
      'Importováno 57 obchodů · přeskočeno EWG.L · neznámé: XYZ · ceny nedostupné: GOOG, V',
    );
    expect(importMessage({ imported: 1, watchlist: 0, skipped: [], unknown: [], failed: [] })).toBe('Importováno 1 obchodů');
  });
});

describe('importMessage with dividends', () => {
  it('names the dividend / tax / fee rows', () => {
    expect(importMessage({ imported: 106, cash: 687, watchlist: 0, skipped: [], unknown: [], failed: [] })).toBe(
      'Importováno 106 obchodů · 687 dividend, daní a poplatků',
    );
    expect(importMessage({ imported: 0, cash: 5, watchlist: 0, skipped: [], unknown: [], failed: [] })).toBe(
      'Importováno 5 dividend, daní a poplatků (obchody beze změny)',
    );
  });
});
