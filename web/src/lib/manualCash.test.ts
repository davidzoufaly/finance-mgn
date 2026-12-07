import { describe, expect, it } from 'vitest';
import { parseManualCash } from './manualCash';

describe('parseManualCash', () => {
  it('a dividend paid outside the broker, in Kč', () => {
    expect(parseManualCash({ date: '2021-08-23', symbol: ' cez.pr ', amount: 1445, note: 'Dividenda za rok 2019' })).toEqual({
      source: 'manual',
      broker: 'fio',
      symbol: 'CEZ.PR',
      date: '2021-08-23',
      kind: 'dividend',
      amount: 1445,
      currency: 'CZK',
      note: 'Dividenda za rok 2019',
    });
  });
  it('keeps a given kind, currency and broker', () => {
    expect(parseManualCash({ date: '2024-01-02', symbol: 'X', amount: -5, kind: 'fee', currency: 'usd', broker: 't212' })).toMatchObject({
      kind: 'fee',
      currency: 'USD',
      broker: 't212',
      amount: -5,
    });
  });
  it('turns away bad input', () => {
    expect(() => parseManualCash({ date: '2021-02-30', symbol: 'X', amount: 1 })).toThrow('Neplatné datum.');
    expect(() => parseManualCash({ date: '2021-02-03', symbol: 'X', amount: 0 })).toThrow('Částka musí být nenulové číslo.');
    expect(() => parseManualCash({ date: '2021-02-03', symbol: 'X', amount: 1, kind: 'gift' })).toThrow('Neplatný druh.');
  });
});
