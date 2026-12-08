import type { CashEvent } from '../../shared/types.ts';

const KINDS: CashEvent['kind'][] = ['dividend', 'tax', 'fee', 'other'];

const realDay = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === s;
};

/**
 * A cash event typed in by hand (e.g. ČEZ dividends paid by its paying agent, not through Fio). Default: a
 * Kč dividend of a position held at Fio. Imports never replace these.
 */
export function parseManualCash(b: {
  date?: unknown;
  symbol?: unknown;
  amount?: unknown;
  kind?: unknown;
  currency?: unknown;
  broker?: unknown;
  note?: unknown;
}): Omit<CashEvent, 'id'> {
  if (!realDay(b.date)) throw new Error('Neplatné datum.');
  const amount = Number(b.amount);
  if (!Number.isFinite(amount) || amount === 0) throw new Error('Částka musí být nenulové číslo.');
  const kind = (b.kind ?? 'dividend') as CashEvent['kind'];
  if (!KINDS.includes(kind)) throw new Error('Neplatný druh.');
  return {
    source: 'manual',
    broker: b.broker === 't212' ? 't212' : 'fio',
    symbol: String(b.symbol ?? '').trim().toUpperCase(),
    date: b.date,
    kind,
    amount,
    currency: String(b.currency ?? 'CZK').trim().toUpperCase() || 'CZK',
    note: String(b.note ?? '').trim(),
  };
}
