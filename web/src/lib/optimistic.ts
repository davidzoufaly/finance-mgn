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

/** Undo of one edit (prev -> next): fields it changed go back to `prev`, everything else keeps `current`. */
export function revertFields(current: Transaction, prev: Transaction, next: Transaction): Transaction {
  const out = { ...current };
  for (const k of Object.keys(prev) as (keyof Transaction)[]) {
    if (next[k] !== prev[k]) (out as Record<string, unknown>)[k] = prev[k];
  }
  return out;
}

/** Marks/unmarks an expense category as paid from the bills account. */
export function applyAccountToggle(state: FinanceState, id: string): FinanceState {
  const cur = state.settings.accountCategoryIds ?? [];
  const accountCategoryIds = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
  return { ...state, settings: { ...state.settings, accountCategoryIds } };
}

/** Saves `value` (k) as the year's original expense plan. */
export function applyInitialPlan(state: FinanceState, value: number): FinanceState {
  return { ...state, settings: { ...state.settings, initialExpensePlan: value } };
}
