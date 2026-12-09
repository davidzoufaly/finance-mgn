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

export interface MortgageRate {
  /** YYYY-MM-DD: the rate applies to payments on or after this date */
  from: string;
  /** yearly, e.g. 0.0489 */
  rate: number;
}

export interface MortgageExtra {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** CZK */
  amount: number;
  note: string;
}

/** One mortgage (annuity loan). Money in whole CZK, not thousands. */
export interface Mortgage {
  /** CZK borrowed */
  principal: number;
  /**
   * Expense category the payments are booked in, by name (ids differ between years), e.g.
   * { parent: 'Pozemek', name: 'Splátky' }; parent '' = a top-level category. Unset = no check.
   */
  paymentCategory?: { parent: string; name: string };
  /** YYYY-MM-DD the contract was signed; a free extra payment is allowed on each anniversary (default: firstPayment) */
  contractDate?: string;
  /** YYYY-MM-DD of the first regular payment; later payments fall on the same day each month */
  firstPayment: string;
  /** original term in months */
  termMonths: number;
  /** sorted by `from`; the first one applies from the start */
  rates: MortgageRate[];
  extras: MortgageExtra[];
  /** after an extra payment the bank lowers the monthly payment ('payment') or keeps it and shortens the term ('term') */
  afterExtra: 'payment' | 'term';
}

// ---------- portfolio ----------
export type Broker = 'fio' | 't212';
export type TradeSource = 'fio-csv' | 't212' | 'manual';

export interface Trade {
  id: number;
  source: TradeSource;
  broker: Broker;
  /** Yahoo symbol, e.g. GOOG, CSG.PR, BMW.DE */
  symbol: string;
  /** YYYY-MM-DD */
  date: string;
  /** local time of the trade (HH:MM or HH:MM:SS), orders trades of one day */
  time?: string;
  side: 'buy' | 'sell';
  quantity: number;
  /** per share, instrument currency (pence already converted to pounds) */
  price: number;
  currency: string;
  fee: number;
  feeCurrency: string;
  /** the fee is our estimate from the broker's price list, not a real number */
  feeEstimated: boolean;
  /** Kč per unit of `currency` the broker actually converted at for this trade (Fio export); else the day's rate */
  fxCzk?: number;
}

/** Money that isn't a trade: dividends, their withholding tax, broker fees, spin-off cash. Signed. */
export interface CashEvent {
  id: number;
  source: TradeSource;
  broker: Broker;
  /** Yahoo symbol it belongs to ('' for account-level items) */
  symbol: string;
  /** YYYY-MM-DD */
  date: string;
  kind: 'dividend' | 'tax' | 'fee' | 'other';
  /** + received, − paid, in `currency` */
  amount: number;
  currency: string;
  /** typed-in rows: what it is (e.g. "Dividenda za rok 2019") */
  note?: string;
}

export interface Quote {
  symbol: string;
  price: number;
  previousClose: number;
  currency: string;
  /** ISO timestamp */
  fetchedAt: string;
}

/** What a holding is, from Yahoo: a stock's sector and country, a fund's sector weights. */
export interface SymbolProfile {
  name: string;
  kind: 'stock' | 'fund';
  /** a stock's sector (Yahoo's English name) */
  sector?: string;
  /** a stock's country */
  country?: string;
  /** a fund's sector weights (Yahoo's keys, e.g. technology: 0.3) */
  sectors?: Record<string, number>;
}

/** What to do with a watchlist stock. */
export type WatchAction = 'sell' | 'reduce' | 'accumulate' | 'buy';

/** A stock on the watchlist: a trade idea (active) or one to keep in mind (passive); done ones are history. */
export interface WatchItem {
  id: number;
  /** Yahoo symbol, upper case */
  symbol: string;
  action: WatchAction;
  note: string;
  active: boolean;
  /** place in the active list: the lower, the higher the priority */
  position: number;
  /** the price to act at, in the stock's currency; null until set */
  targetPrice: number | null;
  /** YYYY-MM-DD */
  addedAt: string;
  /** YYYY-MM-DD; null while open */
  doneAt: string | null;
  /** the price on the day it was marked done (null when no price was known) */
  donePrice: number | null;
  doneCurrency: string | null;
}

/** Cash at Fio e-Broker per currency, from its "Peníze" export. */
export interface FioBalances {
  /** YYYY-MM-DDTHH:MM of the export */
  asOf: string;
  balances: { currency: string; amount: number }[];
}

export interface PortfolioData {
  trades: Trade[];
  /** dividends, taxes, fees (optional: older payloads have none) */
  cash?: CashEvent[];
  quotes: Record<string, Quote>;
  /** symbol → ascending [YYYY-MM-DD, close] (instrument currency, GBp already /100) */
  history: Record<string, [string, number][]>;
  /** symbol → [YYYY-MM-DD, close] of the highest close before `history` starts (all-time high = this, `history` and today's price) */
  earlierHigh?: Record<string, [string, number]>;
  /** some prices are older than 15 min and are being refreshed in the background */
  stale?: boolean;
  /** ISO time of the oldest price of a held position (the page says how fresh the prices are) */
  pricesAsOf?: string;
  /** held symbols Yahoo can't give a price for right now (down, unknown) */
  priceProblems?: string[];
  t212?: T212Status;
  /** cash at Fio from the latest "Peníze" export; none until one is imported */
  fioCash?: FioBalances;
  /** symbol → what it is and where (sector / region views); missing until Yahoo was asked */
  profiles?: Record<string, SymbolProfile>;
  /** the watchlist, open and done items */
  watchlist?: WatchItem[];
  /** the free ideas note on the Watchlist tab */
  watchlistNotes?: string;
}

export interface T212Instrument {
  ticker: string;
  name: string;
  isin: string;
  currency: string;
  /** Yahoo symbol; null when none was found */
  yahoo: string | null;
  /** found automatically (true) or set by the user */
  auto: boolean;
}

export interface T212Status {
  /** a key and secret are in the repo's root .env */
  configured: boolean;
  /** ISO time of the last finished sync */
  syncedAt?: string;
  error?: string;
  cash?: { available: number; currency: string };
  instruments: T212Instrument[];
  /** T212's own position quantities, to check the trades against */
  positions: { ticker: string; quantity: number }[];
  /** T212's positions were fetched at least once (before that, no quantity check) */
  positionsKnown?: boolean;
}

export interface ImportSummary {
  imported: number;
  /** dividend / tax / fee rows */
  cash: number;
  /** symbols Yahoo doesn't know */
  unknown: string[];
  /** symbols Yahoo couldn't be asked about (down, timeout): currency guessed from the suffix */
  failed: string[];
  /** a cash export ("Peníze") was imported: the balances it held */
  balances?: FioBalances['balances'];
}
