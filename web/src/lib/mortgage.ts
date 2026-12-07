import type { Mortgage, MortgageExtra, Transaction } from '../../shared/types.ts';

/**
 * One row of the schedule, money in CZK: a regular payment, or an extra payment on its own date
 * (then only `extra` and `balance` are set).
 */
export interface MortgageMonth {
  kind: 'payment' | 'extra';
  /** YYYY-MM-DD of the payment */
  date: string;
  /** yearly rate on that day */
  rate: number;
  /** regular payment = principal + interest (0 on an extra row) */
  payment: number;
  /** úmor */
  principal: number;
  /** úrok */
  interest: number;
  /** extra payment (extra rows only) */
  extra: number;
  /** what is still owed after this row */
  balance: number;
}

const EPS = 0.005;

/** Monthly payment of an annuity loan. */
export const annuity = (balance: number, rate: number, months: number): number => {
  if (months <= 0) return balance;
  const i = rate / 12;
  return i === 0 ? balance / months : (balance * i) / (1 - (1 + i) ** -months);
};

/** How many payments of `payment` it takes to pay `balance` off. */
const monthsToPay = (balance: number, rate: number, payment: number): number => {
  const i = rate / 12;
  if (i === 0) return Math.ceil(balance / payment - 1e-9);
  const x = 1 - (balance * i) / payment;
  return x <= 0 ? Number.POSITIVE_INFINITY : Math.ceil(-Math.log(x) / Math.log(1 + i) - 1e-9);
};

const pad = (n: number) => String(n).padStart(2, '0');

/** "2024-01-31" + 1 → "2024-02-29": same day each month, clamped to the month's end. */
export const addMonths = (iso: string, n: number): string => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const idx = y * 12 + (m - 1) + n;
  const year = Math.floor(idx / 12);
  const month = (idx % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad(month)}-${pad(Math.min(d, last))}`;
};

const rateAt = (m: Mortgage, date: string): number => {
  const sorted = m.rates.toSorted((a, b) => a.from.localeCompare(b.from));
  return (sorted.findLast((r) => r.from <= date) ?? sorted[0])?.rate ?? 0;
};

/**
 * Month-by-month schedule. A rate change recomputes the payment for the rest of the term (like a
 * refixation). An extra payment is its own row on its own date: it lowers the balance and then either
 * the payment or the term.
 */
export const mortgageSchedule = (m: Mortgage, { withExtras = true } = {}): MortgageMonth[] => {
  const rows: MortgageMonth[] = [];
  const extras = withExtras ? m.extras.toSorted((a, b) => a.date.localeCompare(b.date)) : [];
  let balance = m.principal;
  let remaining = m.termMonths;
  let rate = rateAt(m, m.firstPayment);
  let payment = annuity(balance, rate, remaining);
  let prevDate = '';
  // a safety stop: a payment smaller than the interest would never end
  for (let k = 0; balance > EPS && remaining > 0 && k < m.termMonths * 2; k++) {
    const date = addMonths(m.firstPayment, k);
    for (const e of extras.filter((x) => x.date > prevDate && x.date <= date && x.amount > 0)) {
      const extra = Math.min(e.amount, balance);
      balance -= extra;
      if (balance <= EPS) balance = 0;
      rows.push({ kind: 'extra', date: e.date, rate, payment: 0, principal: 0, interest: 0, extra, balance });
      if (balance === 0) break;
      if (m.afterExtra === 'payment') payment = annuity(balance, rate, remaining);
      else remaining = Math.min(remaining, monthsToPay(balance, rate, payment));
    }
    prevDate = date;
    if (balance === 0) break;
    const r = rateAt(m, date);
    if (r !== rate) {
      rate = r;
      payment = annuity(balance, rate, remaining);
    }
    const interest = (balance * rate) / 12;
    const principal = Math.min(payment - interest, balance);
    balance -= principal;
    if (balance <= EPS) balance = 0;
    remaining--;
    rows.push({ kind: 'payment', date, rate, payment: principal + interest, principal, interest, extra: 0, balance });
  }
  return rows;
};

const total = (rows: readonly MortgageMonth[], f: (r: MortgageMonth) => number) => rows.reduce((a, r) => a + f(r), 0);

const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Where the mortgage stands on `today`: what is paid, what is left, and what is next. */
export const mortgageStatus = (m: Mortgage, today: Date) => {
  const rows = mortgageSchedule(m);
  const plain = mortgageSchedule(m, { withExtras: false });
  const now = isoDay(today);
  const done = rows.filter((r) => r.date <= now);
  const payments = rows.filter((r) => r.kind === 'payment');
  const madeCount = payments.filter((r) => r.date <= now).length;
  const next = payments.find((r) => r.date > now);
  const principalPaid = total(done, (r) => r.principal + r.extra);
  const interestPaid = total(done, (r) => r.interest);
  const interestTotal = total(rows, (r) => r.interest);
  return {
    rows,
    paymentsMade: madeCount,
    /** regular payments in the whole schedule */
    paymentsTotal: payments.length,
    /** regular payments + extras so far */
    paidTotal: principalPaid + interestPaid,
    principalPaid,
    interestPaid,
    extrasPaid: total(done, (r) => r.extra),
    balance: done.at(-1)?.balance ?? m.principal,
    next,
    /** the current rate (of the next payment, else the last one) */
    rate: (next ?? payments.at(-1))?.rate ?? rateAt(m, now),
    endDate: rows.at(-1)?.date,
    paymentsLeft: payments.length - madeCount,
    interestTotal,
    interestLeft: interestTotal - interestPaid,
    /** interest the extra payments save over the whole loan */
    interestSaved: total(plain, (r) => r.interest) - interestTotal,
    /** months the loan ends sooner thanks to the extra payments */
    monthsSaved: plain.length - payments.length,
  };
};

export interface MortgageYear {
  year: number;
  payments: number;
  principal: number;
  interest: number;
  extra: number;
  /** balance after the year's last row */
  balance: number;
}

/** The schedule summed by calendar year. */
export const mortgageByYear = (rows: readonly MortgageMonth[]): MortgageYear[] => {
  const out: MortgageYear[] = [];
  for (const r of rows) {
    const year = Number(r.date.slice(0, 4));
    let y = out.at(-1);
    if (y?.year !== year) {
      y = { year, payments: 0, principal: 0, interest: 0, extra: 0, balance: 0 };
      out.push(y);
    }
    if (r.kind === 'payment') y.payments++;
    y.principal += r.principal;
    y.interest += r.interest;
    y.extra += r.extra;
    y.balance = r.balance;
  }
  return out;
};

const dayMs = 86_400_000;
const utc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

/** `iso` minus `n` working days (Mon–Fri; public holidays are not counted out). */
export const minusWorkdays = (iso: string, n: number): string => {
  let t = utc(iso);
  for (let left = n; left > 0; ) {
    t -= dayMs;
    const wd = new Date(t).getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return new Date(t).toISOString().slice(0, 10);
};

/** The contract: tell the bank in writing at least 10 working days before an extra payment. */
export const EXTRA_NOTICE_WORKDAYS = 10;

/**
 * One extra payment a year is free, on the anniversary of the contract, and the bank must be told
 * 10 working days before. Picks the next anniversary whose deadline (`askBy`) is today or later;
 * `days` counts to that deadline (0 = the last day to ask).
 */
export const nextFreeExtra = (m: Mortgage, today: Date): { date: string; askBy: string; days: number } => {
  const now = isoDay(today);
  const signed = m.contractDate ?? m.firstPayment;
  let n = 12;
  while (minusWorkdays(addMonths(signed, n), EXTRA_NOTICE_WORKDAYS) < now) n += 12;
  const date = addMonths(signed, n);
  const askBy = minusWorkdays(date, EXTRA_NOTICE_WORKDAYS);
  return { date, askBy, days: Math.round((utc(askBy) - utc(now)) / dayMs) };
};

export type PaymentState = 'paid' | 'partial' | 'missing' | 'pending' | 'upcoming';

/** The bank debits a payment due on a weekend or holiday a few days later: wait this long before calling it missing. */
export const PAYMENT_GRACE_DAYS = 5;

export interface PaymentCheck {
  /** the schedule's due date */
  date: string;
  /** regular payment due */
  due: number;
  /** úmor of this payment */
  principal: number;
  /** expenses booked in the payment category in the due month */
  paid: number;
  state: PaymentState;
  txs: Transaction[];
}

const addDays = (iso: string, n: number) => new Date(utc(iso) + n * dayMs).toISOString().slice(0, 10);

/**
 * Matches the schedule's regular payments against real expenses: a payment counts as paid when the
 * expenses booked in its month add up to it (1 Kč of rounding allowed). Within PAYMENT_GRACE_DAYS after
 * the due date it is 'pending', after that 'missing' or 'partial'. Expenses that are an extra payment
 * from `extras` (same amount, within 10 days) are left out; expenses in months without a payment
 * (e.g. interest before the first one) are `other`. Only expenses dated by `today` count.
 */
export const checkPayments = (
  rows: readonly MortgageMonth[],
  all: readonly Transaction[],
  today: Date,
  extras: readonly MortgageExtra[] = [],
) => {
  const now = isoDay(today);
  const isExtra = (t: Transaction) =>
    extras.some((e) => Math.abs(e.amount - t.amount) < 1 && Math.abs(utc(e.date) - utc(t.date)) <= 10 * dayMs);
  const txs = all.filter((t) => t.date <= now && !isExtra(t));
  const regular = rows.filter((r) => r.kind === 'payment');
  const byMonth = new Map<string, Transaction[]>();
  for (const t of txs) {
    const k = t.date.slice(0, 7);
    byMonth.set(k, [...(byMonth.get(k) ?? []), t]);
  }
  const months = new Set(regular.map((r) => r.date.slice(0, 7)));
  const checks: PaymentCheck[] = regular.map((r) => {
    const here = (byMonth.get(r.date.slice(0, 7)) ?? []).toSorted((a, b) => a.date.localeCompare(b.date));
    const paid = here.reduce((a, t) => a + t.amount, 0);
    const due = r.payment;
    const late = addDays(r.date, PAYMENT_GRACE_DAYS) < now;
    const state: PaymentState =
      paid >= due - 1 ? 'paid' : late ? (paid > 0 ? 'partial' : 'missing') : r.date <= now ? 'pending' : 'upcoming';
    return { date: r.date, due, principal: r.principal, paid, state, txs: here };
  });
  const past = checks.filter((c) => c.date <= now);
  const paidChecks = past.filter((c) => c.state === 'paid');
  return {
    checks,
    /** payments due by today */
    dueCount: past.length,
    paidCount: paidChecks.length,
    problems: past.filter((c) => c.state === 'missing' || c.state === 'partial'),
    /** regular payments (and interest before them) really paid, extras left out */
    paidAmount: txs.reduce((a, t) => a + t.amount, 0),
    /** úmor of the payments that are really paid */
    paidPrincipal: paidChecks.reduce((a, c) => a + c.principal, 0),
    other: txs.filter((t) => !months.has(t.date.slice(0, 7))).toSorted((a, b) => a.date.localeCompare(b.date)),
  };
};

/**
 * The day the page shows the mortgage as of: a past year closes on its 31. 12. (like the rest of the
 * app, which feels "at the end of the selected year"); the current year and later show today.
 */
export const mortgageAsOf = (year: number, today: Date): Date =>
  year < today.getFullYear() ? new Date(year, 11, 31, 12) : today;
