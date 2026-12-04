import type { Transaction } from '../../shared/types';

export function parseAmount(input: string): number | null {
  const s = input
    .replace(/[\s  ]/g, '')
    .replace(/(kč|czk)$/i, '');
  // '1.284', '12.500', '1.284.000': dots grouping thousands, not a decimal point
  const norm = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replaceAll('.', '') : s.replace(',', '.');
  if (!/^\d*\.?\d+$|^\d+\.$/.test(norm)) return null;
  const n = Number(norm);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Like parseAmount, but for plan and setting numbers: allows 0 and negatives, ignores a trailing % or Kč. */
export function parseNumber(input: string): number | null {
  const s = input
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(/(kč|czk|%)$/i, '')
    .replace(/^[\u2212\u2013]/, '-')
    .replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function groupByDay(
  txs: Transaction[],
): { date: string; total: number; items: Transaction[] }[] {
  const byDate = new Map<string, Transaction[]>();
  for (const t of txs) {
    const list = byDate.get(t.date);
    if (list) list.push(t);
    else byDate.set(t.date, [t]);
  }
  return [...byDate.entries()]
    .toSorted(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([date, list]) => {
      const items = list.toSorted((a, b) => b.id - a.id);
      const total = items.reduce((s, t) => s + (t.kind === 'income' ? t.amount : -t.amount), 0);
      return { date, total, items };
    });
}

function isValidDate(raw: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Investments may be negative (a sale returns money): "-63 661" → −63661. Never 0. */
export function parseInvestmentAmount(input: string): number | null {
  const m = input.trim().match(/^[-−]\s*(.*)$/);
  const n = parseAmount(m ? (m[1] ?? '') : input);
  return n === null ? null : m ? -n : n;
}

export type TxField = 'date' | 'description' | 'amount' | 'bank' | 'categoryId' | 'note';

export function withField(
  t: Transaction,
  field: TxField,
  raw: string,
): { ok: true; tx: Transaction } | { ok: false; error: string } {
  switch (field) {
    case 'date':
      return isValidDate(raw)
        ? { ok: true, tx: { ...t, date: raw } }
        : { ok: false, error: 'Neplatné datum.' };
    case 'amount': {
      const amount = t.kind === 'investment' ? parseInvestmentAmount(raw) : parseAmount(raw);
      return amount === null
        ? { ok: false, error: 'Neplatná částka.' }
        : { ok: true, tx: { ...t, amount } };
    }
    case 'categoryId':
      return { ok: true, tx: { ...t, categoryId: raw === '' ? null : raw } };
    default:
      return { ok: true, tx: { ...t, [field]: raw.trim() } };
  }
}

/** Index of `date` in days sorted newest first; a day without transactions → the next older one (else the oldest). */
export function dayIndex(days: readonly string[], date: string): number {
  if (days.length === 0) return -1;
  const i = days.findIndex((d) => d <= date);
  return i < 0 ? days.length - 1 : i;
}
