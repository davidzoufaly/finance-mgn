import type { Trade } from '../../shared/types.ts';

/**
 * Puts raw trades (Fio export, Trading 212) into today's shares: each split dated after the trade
 * multiplies its quantity and divides its price. The Yahoo export is already adjusted and stays as it is.
 */
export function adjustForSplits<T extends Trade>(trades: T[], splits: Record<string, [string, number][]>): T[] {
  return trades.map((t) => {
    if (t.source === 'yahoo-csv') return t;
    const f = (splits[t.symbol] ?? []).filter(([d]) => d > t.date).reduce((a, [, r]) => a * r, 1);
    return f === 1 ? t : { ...t, quantity: t.quantity * f, price: t.price / f };
  });
}
