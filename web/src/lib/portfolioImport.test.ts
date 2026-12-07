import { describe, expect, it } from 'vitest';
import { importMessage, notFioReason } from './portfolioImport';

describe('notFioReason', () => {
  it('a Fio export is fine', () => {
    expect(notFioReason('﻿Datum;Čas;Typ;Směr;Symbol;Cena;Počet;Měna\r\n')).toBeNull();
  });
  it('a Yahoo portfolio CSV is turned away with a pointer to the Fio export', () => {
    expect(
      notFioReason('Symbol,Current Price,Date,Time,Change,Open,High,Low,Volume,Trade Date,Purchase Price'),
    ).toBe(
      'Import z Yahoo Finance už aplikace nepoužívá. Stáhni export z Fio e-Brokeru (skill /fio-ebroker-export).',
    );
  });
  it('anything else', () => {
    expect(notFioReason('a,b\n1,2')).toBe(
      'Tohle není export obchodů z Fio e-Brokeru (skill /fio-ebroker-export).',
    );
  });
});

describe('importMessage', () => {
  it('trades, dividends and symbols Yahoo had no price for', () => {
    expect(importMessage({ imported: 106, cash: 687, unknown: ['FIT'], failed: ['GOOG'] })).toBe(
      'Importováno 106 obchodů · 687 dividend, daní a poplatků · neznámé: FIT · ceny nedostupné: GOOG',
    );
    expect(importMessage({ imported: 0, cash: 5, unknown: [], failed: [] })).toBe(
      'Importováno 5 dividend, daní a poplatků (obchody beze změny)',
    );
    expect(importMessage({ imported: 1, cash: 0, unknown: [], failed: [] })).toBe('Importováno 1 obchodů');
  });
});

describe('the Fio cash export', () => {
  it('is accepted too', () => {
    expect(notFioReason('﻿Datum;Čas;Měna;Celkem;Na cestě;V nákupech\r\n')).toBeNull();
  });
  it('its import says which balances came in', () => {
    expect(
      importMessage({
        imported: 0,
        cash: 0,
        unknown: [],
        failed: [],
        balances: [
          { currency: 'CZK', amount: 882.31 },
          { currency: 'USD', amount: 15.81 },
        ],
      }),
    ).toBe('Importována hotovost Fio: CZK, USD');
  });
});
