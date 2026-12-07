import { describe, expect, it } from 'vitest';
import { guessYahooSymbol, pickYahooSymbol } from './t212';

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
