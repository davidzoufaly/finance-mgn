import { describe, expect, it } from 'vitest';
import type { FinanceState, Transaction } from '../../shared/types';
import { applyTxAdd, applyTxDelete, applyTxEdit } from './optimistic';

const tx = (o: Partial<Transaction>): Transaction => ({
  id: 1, kind: 'expense', categoryId: 'A', amount: 100, date: '2026-01-01',
  bank: 'KB', description: 'd', note: '', ...o,
});
const state = (): FinanceState =>
  ({ year: 2026, years: [2026], transactions: [tx({ id: 1 }), tx({ id: 2 })] }) as unknown as FinanceState;

describe('optimistic', () => {
  it('applyTxEdit replaces by id', () => {
    const s = applyTxEdit(state(), tx({ id: 2, amount: 5 }));
    expect(s.transactions.map((t) => t.amount)).toEqual([100, 5]);
  });
  it('applyTxEdit drops tx moved to another year', () => {
    const s = applyTxEdit(state(), tx({ id: 2, date: '2025-12-31' }));
    expect(s.transactions.map((t) => t.id)).toEqual([1]);
  });
  it('applyTxDelete removes', () => {
    expect(applyTxDelete(state(), 1).transactions.map((t) => t.id)).toEqual([2]);
  });
  it('applyTxAdd adds only same-year', () => {
    expect(applyTxAdd(state(), tx({ id: -9 })).transactions).toHaveLength(3);
    expect(applyTxAdd(state(), tx({ id: -9, date: '2025-01-01' })).transactions).toHaveLength(2);
  });
  it('inputs are not mutated', () => {
    const s = state();
    const t = tx({ id: 2, amount: 5 });
    applyTxEdit(s, t); applyTxDelete(s, 1); applyTxAdd(s, tx({ id: -1 }));
    expect(s).toEqual(state());
    expect(t).toEqual(tx({ id: 2, amount: 5 }));
  });
});
