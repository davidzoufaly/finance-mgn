import type { FinanceState, Transaction } from '../../shared/types.ts';

const inYear = (state: FinanceState, tx: Transaction) => tx.date.startsWith(`${state.year}-`);

export function applyTxEdit(state: FinanceState, tx: Transaction): FinanceState {
  const rest = state.transactions.map((t) => (t.id === tx.id ? tx : t));
  return { ...state, transactions: inYear(state, tx) ? rest : rest.filter((t) => t.id !== tx.id) };
}

export function applyTxDelete(state: FinanceState, id: number): FinanceState {
  return { ...state, transactions: state.transactions.filter((t) => t.id !== id) };
}

export function applyTxAdd(state: FinanceState, tx: Transaction): FinanceState {
  return inYear(state, tx) ? { ...state, transactions: [...state.transactions, tx] } : state;
}
