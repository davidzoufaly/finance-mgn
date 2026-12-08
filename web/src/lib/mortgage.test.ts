import { describe, expect, it } from 'vitest';
import type { Mortgage } from '../../shared/types.ts';
import { addMonths, annuity, mortgageByYear, mortgageSchedule, checkPayments, minusWorkdays, mortgageAsOf, mortgageStatus, nextFreeExtra } from './mortgage';

const base: Mortgage = {
  principal: 1_200_000,
  firstPayment: '2024-01-15',
  termMonths: 120,
  rates: [{ from: '2024-01-01', rate: 0.06 }],
  extras: [],
  afterExtra: 'payment',
};
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe('annuity', () => {
  it('matches the textbook payment', () => {
    // 1.2M, 6 %, 10 years → 13 322.46 Kč
    expect(annuity(1_200_000, 0.06, 120)).toBeCloseTo(13_322.46, 1);
  });
  it('with zero interest it is a plain split', () => {
    expect(annuity(1200, 0, 12)).toBe(100);
  });
});

describe('addMonths', () => {
  it('keeps the day, clamped to the month end', () => {
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2024-01-15', 13)).toBe('2025-02-15');
  });
});

describe('mortgageSchedule', () => {
  it('pays the loan off exactly in the term', () => {
    const rows = mortgageSchedule(base);
    expect(rows).toHaveLength(120);
    expect(rows.at(-1)!.balance).toBe(0);
    expect(sum(rows.map((r) => r.principal))).toBeCloseTo(1_200_000, 2);
    expect(rows[0]!.interest).toBeCloseTo(6000, 2);
    expect(rows[0]!.principal + rows[0]!.interest).toBeCloseTo(13_322.46, 1);
  });

  it('a new rate recomputes the payment for the rest of the term', () => {
    const rows = mortgageSchedule({ ...base, rates: [...base.rates, { from: '2029-01-01', rate: 0.03 }] });
    expect(rows).toHaveLength(120);
    expect(rows.at(-1)!.balance).toBe(0);
    const before = rows.find((r) => r.date === '2028-12-15')!;
    const after = rows.find((r) => r.date === '2029-01-15')!;
    expect(after.rate).toBe(0.03);
    expect(after.payment).toBeLessThan(before.payment);
  });

  it('an extra payment lowers the payment and keeps the end date', () => {
    const rows = mortgageSchedule({ ...base, extras: [{ id: 'a', date: '2026-06-01', amount: 200_000, note: '' }] });
    expect(rows.filter((r) => r.kind === 'payment')).toHaveLength(120);
    const may = rows.find((r) => r.date === '2026-05-15')!;
    const extra = rows.find((r) => r.kind === 'extra')!;
    const jun = rows.find((r) => r.date === '2026-06-15')!;
    // the extra is its own row on its own date, between May and June
    expect(extra.date).toBe('2026-06-01');
    expect(extra.extra).toBe(200_000);
    expect(extra.balance).toBeCloseTo(may.balance - 200_000, 6);
    expect(jun.payment).toBeLessThan(may.payment);
  });

  it("an extra payment in 'term' mode keeps the payment and ends sooner", () => {
    const rows = mortgageSchedule({
      ...base,
      afterExtra: 'term',
      extras: [{ id: 'a', date: '2026-06-01', amount: 200_000, note: '' }],
    });
    expect(rows.length).toBeLessThan(120);
    expect(rows.at(-1)!.balance).toBe(0);
    expect(rows[40]!.payment).toBeCloseTo(rows[0]!.payment, 6);
  });

  it('an extra bigger than the balance pays it off', () => {
    const rows = mortgageSchedule({ ...base, extras: [{ id: 'a', date: '2025-01-10', amount: 9_999_999, note: '' }] });
    expect(rows.at(-1)!).toMatchObject({ kind: 'extra', date: '2025-01-10', balance: 0 });
  });
});

describe('mortgageStatus', () => {
  it('splits what is paid by today from what is left', () => {
    const m = { ...base, extras: [{ id: 'a', date: '2024-06-01', amount: 100_000, note: '' }] };
    const s = mortgageStatus(m, new Date('2025-01-20T12:00:00'));
    // 13 payments (Jan 2024 – Jan 2025)
    expect(s.paymentsMade).toBe(13);
    expect(s.extrasPaid).toBe(100_000);
    expect(s.principalPaid + s.balance).toBeCloseTo(1_200_000, 2);
    expect(s.paidTotal).toBeCloseTo(s.principalPaid + s.interestPaid, 2);
    expect(s.next?.date).toBe('2025-02-15');
    expect(s.interestSaved).toBeGreaterThan(0);
  });
  it('before the first payment nothing is paid', () => {
    const s = mortgageStatus(base, new Date('2023-12-01T12:00:00'));
    expect(s.paymentsMade).toBe(0);
    expect(s.balance).toBe(1_200_000);
    expect(s.next?.date).toBe('2024-01-15');
  });
});

describe('mortgageByYear', () => {
  it('adds up each calendar year and keeps the year-end balance', () => {
    const years = mortgageByYear(mortgageSchedule(base));
    expect(years).toHaveLength(10);
    expect(years[0]!.year).toBe(2024);
    expect(years[0]!.payments).toBe(12);
    expect(sum(years.map((y) => y.principal))).toBeCloseTo(1_200_000, 2);
    expect(years.at(-1)!.balance).toBe(0);
  });
});

describe('minusWorkdays', () => {
  it('skips weekends', () => {
    // Tue 31. 8. 2027 − 10 working days = Tue 17. 8. 2027
    expect(minusWorkdays('2027-08-31', 10)).toBe('2027-08-17');
    // Mon 6. 1. 2025 − 1 = Fri 3. 1.
    expect(minusWorkdays('2025-01-06', 1)).toBe('2025-01-03');
  });
});

describe('nextFreeExtra', () => {
  const m = { ...base, contractDate: '2026-08-31' };
  it('counts down to the last day to ask the bank before the next anniversary', () => {
    expect(nextFreeExtra(m, new Date('2026-12-07T12:00:00'))).toEqual({ date: '2027-08-31', askBy: '2027-08-17', days: 253 });
  });
  it('is 0 on the last day to ask', () => {
    expect(nextFreeExtra(m, new Date('2027-08-17T12:00:00')).days).toBe(0);
  });
  it('once the deadline passed, it is next year', () => {
    expect(nextFreeExtra(m, new Date('2027-08-18T12:00:00')).date).toBe('2028-08-31');
  });
  it('without a contract date it counts from the first payment', () => {
    expect(nextFreeExtra(base, new Date('2024-03-01T12:00:00')).date).toBe('2025-01-15');
  });
});

describe('checkPayments', () => {
  const tx = (date: string, amount: number) =>
    ({ id: 0, kind: 'expense', categoryId: 'H2', amount, date, bank: 'uni', description: '', note: '' }) as const;
  const rows = mortgageSchedule(base).slice(0, 4); // Jan–Apr 2024, 13 322,46 Kč each
  const today = new Date('2024-03-25T12:00:00');

  it('marks each due payment by the expenses of its month', () => {
    const r = checkPayments(rows, [tx('2024-01-14', 13_323), tx('2024-02-20', 5000), tx('2023-12-20', 4000)], today);
    expect(r.checks.map((c) => c.state)).toEqual(['paid', 'partial', 'missing', 'upcoming']);
    expect(r.dueCount).toBe(3);
    expect(r.paidCount).toBe(1);
    expect(r.problems.map((c) => c.date)).toEqual(['2024-02-15', '2024-03-15']);
    expect(r.paidPrincipal).toBeCloseTo(rows[0]!.principal, 6);
    expect(r.other.map((t) => t.date)).toEqual(['2023-12-20']);
  });
  it('a payment made early counts as paid', () => {
    // paid on 2. 4., due on 15. 4., looked at on 5. 4.
    const r = checkPayments(rows, [tx('2024-04-02', 13_322)], new Date('2024-04-05T12:00:00'));
    expect(r.checks[3]!.state).toBe('paid');
  });
});

describe('mortgageAsOf', () => {
  const today = new Date('2027-03-10T12:00:00');
  it('a past year is seen at its last day', () => {
    const d = mortgageAsOf(2026, today);
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 11, 31]);
  });
  it('the current and future years are seen today', () => {
    expect(mortgageAsOf(2027, today)).toBe(today);
    expect(mortgageAsOf(2028, today)).toBe(today);
  });
  it('at 31. 12. the year-end payment counts as made', () => {
    const m = { ...base, firstPayment: '2026-10-25' };
    expect(mortgageStatus(m, mortgageAsOf(2026, today)).paymentsMade).toBe(3);
  });
});

describe('checkPayments as of a day', () => {
  const tx = (date: string, amount: number) =>
    ({ id: 0, kind: 'expense', categoryId: 'H2', amount, date, bank: 'uni', description: '', note: '' }) as const;
  it('ignores expenses after that day', () => {
    const rows = mortgageSchedule(base).slice(0, 2);
    const r = checkPayments(rows, [tx('2023-12-20', 4000), tx('2024-01-14', 13_323)], new Date('2023-12-31T12:00:00'));
    expect(r.paidAmount).toBe(4000);
    expect(r.checks[0]!.state).toBe('upcoming');
  });
});

describe('extra payments count on their own date', () => {
  const m = { ...base, extras: [{ id: 'a', date: '2026-12-28', amount: 100_000, note: '' }] };
  it('the balance drops on the day of the extra, not at the next payment', () => {
    const before = mortgageStatus(m, new Date('2026-12-27T12:00:00'));
    const after = mortgageStatus(m, new Date('2026-12-29T12:00:00'));
    expect(after.extrasPaid).toBe(100_000);
    expect(before.balance - after.balance).toBeCloseTo(100_000, 6);
  });
  it('a late December extra belongs to its own year', () => {
    const years = mortgageByYear(mortgageSchedule(m));
    expect(years.find((y) => y.year === 2026)!.extra).toBe(100_000);
    expect(years.find((y) => y.year === 2027)!.extra).toBe(0);
    expect(years.find((y) => y.year === 2026)!.payments).toBe(12);
  });
});

describe('checkPayments grace and extras', () => {
  const tx = (date: string, amount: number) =>
    ({ id: 0, kind: 'expense', categoryId: 'H2', amount, date, bank: 'uni', description: '', note: '' }) as const;
  const rows = mortgageSchedule(base).slice(0, 2); // 15. 1. and 15. 2. 2024
  it('a payment not seen yet is pending for a few days, then missing', () => {
    expect(checkPayments(rows, [], new Date('2024-01-15T12:00:00')).checks[0]!.state).toBe('pending');
    expect(checkPayments(rows, [], new Date('2024-01-20T12:00:00')).checks[0]!.state).toBe('pending');
    const late = checkPayments(rows, [], new Date('2024-01-21T12:00:00'));
    expect(late.checks[0]!.state).toBe('missing');
    expect(late.problems).toHaveLength(1);
  });
  it('an expense that is an extra payment is not taken for a regular one', () => {
    const extras = [{ id: 'x', date: '2024-02-01', amount: 50_000, note: '' }];
    const r = checkPayments(rows, [tx('2024-01-14', 13_323), tx('2024-02-03', 50_000)], new Date('2024-02-28T12:00:00'), extras);
    expect(r.checks[1]!.state).toBe('missing');
    expect(r.paidAmount).toBe(13_323);
  });
});
