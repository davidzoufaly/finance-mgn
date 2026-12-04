/** Money in the DB: transactions in CZK, plans and snapshots in thousands of CZK (like the sheet). */

export type CategoryKind = 'expense' | 'income';
export type TransactionKind = 'expense' | 'income' | 'investment';
export type SnapshotSection = 'asset' | 'property';

export interface Category {
  id: string;
  kind: CategoryKind;
  parentId: string | null;
  name: string;
  sort: number;
}

export interface Plan {
  year: number;
  categoryId: string;
  /** thousands CZK per year */
  realistic: number;
  negative: number;
  positive: number;
}

export interface Transaction {
  id: number;
  kind: TransactionKind;
  categoryId: string | null;
  /** CZK, always positive */
  amount: number;
  /** YYYY-MM-DD */
  date: string;
  bank: string;
  description: string;
  note: string;
}

export type TransactionInput = Omit<Transaction, 'id'>;

export interface SnapshotItem {
  section: SnapshotSection;
  name: string;
  /** akcie | cash | valuty | krypto | zlato | nemovitost | závazkové vztahy | movitý */
  type: string;
  /** thousands CZK */
  value: number;
}

export interface Snapshot {
  id: number;
  /** YYYY-MM-DD */
  date: string;
  label: string;
  items: SnapshotItem[];
}

export type SnapshotInput = Omit<Snapshot, 'id'>;

export interface Settings {
  /** yearly net worth growth goal, e.g. 0.25 */
  growthGoalYear: number;
  /** share of income to save monthly, excluding land costs */
  saveGoal: number;
  /** id of the expense category treated as "land" (excluded from save goal) */
  landCategoryId: string;
  /** income categories counted as disposable income */
  disposableIncomeIds: string[];
  /** thousands CZK */
  retirementTarget: number;
  reserveMonths: number;
  /** YYYY-MM-DD */
  quitDate: string;
  /** @deprecated fixed split of the old sheet; kept for old data. Use `allocations`. */
  allocation: { cash: number; btc: number; gold: number; etf: number; stocks: number };
  /** Monthly split of free money: editable list. `invest: false` stays in cash (not in the yearly invest plan). */
  allocations?: AllocationItem[];
  assetTargets: { gold: number; btc: number; cash: number };
  /**
   * Per-year choices of which categories play a role (ids differ between years).
   * Server-side storage; clients get `landCategoryId` / `disposableIncomeIds` already resolved for the year.
   */
  byYear?: Record<string, { landCategoryId?: string; disposableIncomeIds?: string[]; accountCategoryIds?: string[]; initialExpensePlan?: number }>;
  /** expense categories paid from the bills account (per year; resolved by the server, default []) */
  accountCategoryIds?: string[];
  /** original yearly expense plan total, k (per year; undefined = not saved) */
  initialExpensePlan?: number;
}

export interface AllocationItem {
  id: string;
  label: string;
  /** share of free money, 0–1 */
  pct: number;
  invest: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  growthGoalYear: 0.25,
  saveGoal: 0.5,
  landCategoryId: 'H',
  disposableIncomeIds: ['INC_1', 'INC_4', 'INC_5'],
  retirementTarget: 25000,
  reserveMonths: 6,
  quitDate: '2030-03-01',
  allocation: { cash: 0.5, btc: 0.025, gold: 0.025, etf: 0.225, stocks: 0.225 },
  assetTargets: { gold: 0.01, btc: 0.01, cash: 0.01 },
};

export interface FinanceState {
  year: number;
  years: number[];
  categories: Category[];
  plans: Plan[];
  transactions: Transaction[];
  snapshots: Snapshot[];
  settings: Settings;
}
