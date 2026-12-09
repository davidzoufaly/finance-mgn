/**
 * How far a stock is from its all-time high, as arrows: up near the high (within 10 / 5 / 3 % → 1 / 2 / 3),
 * down deep under it (20 / 30 / 50 % or more → 1 / 2 / 3). `v` is price / ATH − 1 (0 or below).
 * Compared as shown (one decimal of a %): a gap that reads −3,0 % counts as within 3 %.
 */
export function athLevel(v: number): { dir: 'up' | 'down'; n: 1 | 2 | 3 } | undefined {
  if (!Number.isFinite(v)) return undefined;
  const gap = Math.round(Math.abs(v) * 1000); // in tenths of a %
  if (gap <= 30) return { dir: 'up', n: 3 };
  if (gap <= 50) return { dir: 'up', n: 2 };
  if (gap <= 100) return { dir: 'up', n: 1 };
  if (gap >= 500) return { dir: 'down', n: 3 };
  if (gap >= 300) return { dir: 'down', n: 2 };
  if (gap >= 200) return { dir: 'down', n: 1 };
  return undefined;
}
