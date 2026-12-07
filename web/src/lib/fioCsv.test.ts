import { describe, expect, it } from 'vitest';
import { fioSymbolToYahoo, isFioCsv, parseFioCsv } from './fioCsv';

const HEADER =
  'Datum;Čas;Typ;Směr;Symbol;Cena;Počet;Měna;Objem CZK;Poplatky CZK;Objem USD;Poplatky USD;Objem EUR;Poplatky EUR;Text Fio';
const file = (...rows: string[]) => `﻿${[HEADER, ...rows].join('\r\n')}\r\n`;

describe('isFioCsv', () => {
  it('recognises the e-Broker export by its header', () => {
    expect(isFioCsv(file())).toBe(true);
    expect(isFioCsv('Symbol,Current Price,Date')).toBe(false);
  });
});

describe('fioSymbolToYahoo', () => {
  it('translates Fio codes to Yahoo symbols', () => {
    expect(fioSymbolToYahoo('BAACSG', 'CZK')).toBe('CSG.PR');
    expect(fioSymbolToYahoo('BAACEZ', 'CZK')).toBe('CEZ.PR');
    expect(fioSymbolToYahoo('BAACZGCE', 'CZK')).toBe('COLT.PR');
    expect(fioSymbolToYahoo('BAAGECBA', 'CZK')).toBe('MONET.PR');
    expect(fioSymbolToYahoo('BAAPRIUA', 'CZK')).toBe('PRIUA.PR');
    expect(fioSymbolToYahoo('BAAKOMB', 'CZK')).toBe('KOMB.PR');
    expect(fioSymbolToYahoo('FB*', 'USD')).toBe('META');
    expect(fioSymbolToYahoo('FIT*', 'USD')).toBe('FIT');
    expect(fioSymbolToYahoo('BRK B', 'USD')).toBe('BRK-B');
    expect(fioSymbolToYahoo('BMW', 'EUR')).toBe('BMW.DE');
    expect(fioSymbolToYahoo('NVDA', 'USD')).toBe('NVDA');
  });
});

describe('parseFioCsv', () => {
  it('a USD buy gets the Kč rate of its currency exchange at the same moment', () => {
    const trades = parseFioCsv(
      file(
        '31.07.2015;21:30;Směna měn;Nákup;USD;24,9594077;247,83;CZK;-6185,69;0,00;;;;;Nákup',
        '31.07.2015;21:30;Nákup;Nákup;DIS;119,94;2,00;USD;;;-247,83;7,95;;;Nákup',
      ),
    );
    expect(trades).toEqual([
      {
        source: 'fio-csv',
        broker: 'fio',
        symbol: 'DIS',
        date: '2015-07-31',
        side: 'buy',
        quantity: 2,
        price: 119.94,
        currency: 'USD',
        fee: 7.95,
        feeCurrency: 'USD',
        feeEstimated: false,
        fxCzk: 24.9594077,
      },
    ]);
  });

  it('a USD sell converted back to Kč uses 1 / the exchange price', () => {
    const [t] = parseFioCsv(
      file(
        '21.08.2015;16:35;Směna měn;Nákup;CZK;0,0427705;4433,20;USD;;;-189,61;0,00;;;Nákup',
        '21.08.2015;16:35;Prodej;Prodej;DIS;98,79;2,00;USD;;;189,61;7,97;;;Prodej',
      ),
    );
    expect(t).toMatchObject({ side: 'sell', price: 98.79, fee: 7.97, feeCurrency: 'USD' });
    expect(t!.fxCzk).toBeCloseTo(1 / 0.0427705, 9);
  });

  it('Kč trades, trades without an exchange, transfers and Czech symbols', () => {
    const trades = parseFioCsv(
      file(
        '06.11.2026;09:00;Nákup;Nákup;BAACSG;328,00;50,00;CZK;-16447,60;47,60;;;;;Nákup',
        '09.11.2026;17:34;Nákup;Nákup;NVDA;174,708125;16,00;USD;;;-2803,28;7,95;;;Nákup',
        '02.03.2026;11:31;Převod USD;Odchozí;;;;USD;;;-10,00;0,00;;;Převod na účet',
        '06.01.2025;10:00;Nákup;Nákup;BMW;78,30;13,00;EUR;;;;;-1021,85;3,95;Nákup',
      ),
    );
    expect(trades.map((t) => [t.symbol, t.currency, t.fee, t.feeCurrency, t.fxCzk])).toEqual([
      ['CSG.PR', 'CZK', 47.6, 'CZK', undefined],
      ['NVDA', 'USD', 7.95, 'USD', undefined],
      ['BMW.DE', 'EUR', 3.95, 'EUR', undefined],
    ]);
  });
});
