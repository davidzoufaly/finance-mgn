import { describe, expect, it } from 'vitest';
import {
  fioSymbolToYahoo,
  isFioCashCsv,
  isFioCsv,
  parseFioBalances,
  parseFioCash,
  parseFioCsv,
  splitFioLine,
} from './fioCsv';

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
        time: '21:30',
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

describe('parseFioCsv spin-off shares', () => {
  it('shares credited in a spin-off are a buy at zero price', () => {
    const trades = parseFioCsv(
      file("01.10.2025;00:00;Spin-off (připsání akcií);Příchozí;SFGYY;;80;;;;;;;;SONY - Spin-off (0,2 SFGYY p/s)"),
    );
    expect(trades).toEqual([
      {
        source: 'fio-csv',
        broker: 'fio',
        symbol: 'SFGYY',
        date: '2025-10-01',
        side: 'buy',
        quantity: 80,
        price: 0,
        currency: 'USD',
        fee: 0,
        feeCurrency: 'USD',
        feeEstimated: false,
        time: '00:00',
      },
    ]);
  });
});

describe('parseFioCash', () => {
  it('dividends, their tax, tax corrections, ADR fees, spin-off cash and refunds, signed in their currency', () => {
    const cash = parseFioCash(
      file(
        '27.11.2015;00:00;Dividenda;Příchozí;SBUX;1,00;0,40;USD;;;0,40;0,00;;;SBUX - Dividenda - USA',
        '27.11.2015;00:00;Daň z dividendy;Odchozí;SBUX;1,00;-0,06;USD;;;-0,06;0,00;;;SBUX - Daň z divid.',
        '15.04.2024;00:00;Oprava daně z dividendy;Příchozí;MSFT;1,00;4,05;USD;;;4,05;0,00;;;MSFT - Oprava daně',
        '12.12.2023;00:00;ADR poplatek;Odchozí;SONY;1,00;-2,17;USD;;;-2,17;0,00;;;SONY - ADR Fee',
        '08.11.2021;00:00;Kompenzace spin-off;Příchozí;IBM;1,00;4,14;USD;;;4,14;0,00;;;IBM - Finanční kompenzace',
        '13.10.2026;00:00;Vrácení poplatku FINRA;Příchozí;;;0,07;USD;;;0,07;-0,07;;;Vrácení poplatků FINRA',
        '20.06.2024;00:00;Dividenda;Příchozí;BAACEZ;1,00;1520,00;CZK;1520,00;0,00;;;;;CEZ - Dividenda',
        '26.05.2017;00:00;Převod USD;Odchozí;;;;USD;;;-20,00;0,00;;;Převod na účet',
        '31.07.2015;21:30;Nákup;Nákup;DIS;119,94;2,00;USD;;;-247,83;7,95;;;Nákup',
      ),
    );
    expect(cash.map((c) => [c.date, c.kind, c.symbol, c.amount, c.currency])).toEqual([
      ['2015-11-27', 'dividend', 'SBUX', 0.4, 'USD'],
      ['2015-11-27', 'tax', 'SBUX', -0.06, 'USD'],
      ['2024-04-15', 'tax', 'MSFT', 4.05, 'USD'],
      ['2023-12-12', 'fee', 'SONY', -2.17, 'USD'],
      ['2021-11-08', 'other', 'IBM', 4.14, 'USD'],
      ['2026-10-13', 'fee', '', 0.07, 'USD'],
      ['2024-06-20', 'dividend', 'CEZ.PR', 1520, 'CZK'],
    ]);
    expect(cash[0]).toMatchObject({ source: 'fio-csv', broker: 'fio' });
  });
});

describe('splitFioLine', () => {
  it('a quoted field may hold a semicolon or a doubled quote (as the export skill writes them)', () => {
    expect(splitFioLine('a;"b;c";"say ""hi""";d')).toEqual(['a', 'b;c', 'say "hi"', 'd']);
    expect(splitFioLine('a;;b')).toEqual(['a', '', 'b']);
  });
  it('a dividend whose text has a semicolon still reads right', () => {
    const [c] = parseFioCash(file('27.11.2015;00:00;Dividenda;Příchozí;SBUX;1,00;0,40;USD;;;0,40;0,00;;;"SBUX - Dividenda; USA"'));
    expect(c).toMatchObject({ symbol: 'SBUX', amount: 0.4, currency: 'USD' });
  });
});

describe('Fio cash balances ("Peníze" export)', () => {
  const CASH_HEADER =
    'Datum;Čas;Měna;Celkem;Na cestě;V nákupech;V prodejích;Kupní síla;Peníze k výběru;Kupní síla 2';
  const cashFile = (...rows: string[]) => `﻿${[CASH_HEADER, ...rows].join('\r\n')}\r\n`;
  const sample = cashFile(
    '07.12.2026;17:40;CZK;882,31;;;;882,31;882,00;882,31',
    '07.12.2026;17:40;USD;15,81;0,00;0,00;11250,14;15,81;15,81;15,81',
    '07.12.2026;17:40;EUR;0,11;;;;0,11;0,11;0,11',
    '07.12.2026;17:40;PLN;;;;;0,00;0,00;0,00',
    '07.12.2026;17:40;GBP;;;;;0,00;0,00;0,00',
  );

  it('is told apart from the trade export by its header', () => {
    expect(isFioCashCsv(sample)).toBe(true);
    expect(isFioCsv(sample)).toBe(false);
    expect(isFioCashCsv(file())).toBe(false);
  });

  it('reads each currency\'s total, skipping empty ones, with the time of the export', () => {
    expect(parseFioBalances(sample)).toEqual({
      asOf: '2026-12-07T17:40',
      balances: [
        { currency: 'CZK', amount: 882.31 },
        { currency: 'USD', amount: 15.81 },
        { currency: 'EUR', amount: 0.11 },
      ],
    });
  });

  it('a file without any rows gives nothing', () => {
    expect(parseFioBalances(cashFile())).toBeNull();
  });
});
