import { describe, expect, it } from 'vitest';
import type { FinanceState, Transaction } from '../../shared/types';
import { applyAccountToggle, applyInitialPlan, applyTxAdd, applyTxDelete, applyTxEdit, revertFields } from './optimistic';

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

describe('revertFields', () => {
  const prev = tx({ id: 1, description: 'a' });
  it('preserves later edits to other fields', () => {
    const next = { ...prev, description: 'b' };
    const current = { ...next, amount: 999, date: '2026-02-02' };
    expect(revertFields(current, prev, next)).toEqual({ ...current, description: 'a' });
  });
  it('reverts only the changed field', () => {
    const next = { ...prev, amount: 5 };
    expect(revertFields(next, prev, next)).toEqual(prev);
  });
  it('reverts all fields of a multi-field edit', () => {
    const next = { ...prev, amount: 5, note: 'n', categoryId: 'B' };
    const current = { ...next, description: 'later' };
    expect(revertFields(current, prev, next)).toEqual({ ...prev, description: 'later' });
  });
});

const withMarks = (ids?: string[]) => ({ settings: { accountCategoryIds: ids } }) as unknown as FinanceState;

describe('applyAccountToggle', () => {
  it('two toggles in a row keep both marks', () => {
    const s = applyAccountToggle(applyAccountToggle(withMarks([]), 'A1'), 'A2');
    expect(s.settings.accountCategoryIds).toEqual(['A1', 'A2']);
  });
  it('toggling a marked id removes it', () => {
    expect(applyAccountToggle(withMarks(['A1', 'A2']), 'A1').settings.accountCategoryIds).toEqual(['A2']);
  });
  it('works when the setting is missing', () => {
    expect(applyAccountToggle(withMarks(undefined), 'A1').settings.accountCategoryIds).toEqual(['A1']);
  });
});

describe('applyInitialPlan', () => {
  it('sets the original and keeps other settings', () => {
    const s = applyInitialPlan(withMarks(['A1']), 1050);
    expect(s.settings.initialExpensePlan).toBe(1050);
    expect(s.settings.accountCategoryIds).toEqual(['A1']);
  });
});
