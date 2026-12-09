import type { Verdict } from '../../shared/analysis';

/**
 * The analysis page's calculator: the /stock-analysis skill's `valuation.py scenarios` maths, so the presets
 * show the same rows as the report's table. EPS grows `growth` % a year for `years`, times the exit P/E.
 */
export interface CalcBase {
  price: number;
  eps: number;
  /** fiscal years of EPS growth */
  years: number;
  /** years held, from today to the target (default `years`); the return is over this */
  hold?: number;
  /** dividend per share a year: its yield follows the price, as in valuation.py */
  dividend: number;
}

export function scenario(b: CalcBase, growthPct: number, pe: number) {
  const hold = b.hold ?? b.years;
  const epsEnd = b.eps * (1 + growthPct / 100) ** b.years;
  const target = epsEnd * pe;
  const ok = b.price > 0 && target > 0 && hold > 0;
  const total = ok ? target / b.price - 1 : Number.NaN;
  const yearly = ok ? (target / b.price) ** (1 / hold) - 1 : Number.NaN;
  return { epsEnd, target, total, yearly, withDiv: yearly + (ok ? b.dividend / b.price : 0) };
}

/** The calculator block's dividend per share: its yield is given at the report's price. */
export const dividendOf = (b: { price: number; divYield: number }) => (b.divYield / 100) * b.price;

/**
 * Where a price sits among the zones (cheapest first): the index of the zone holding it. The upper bound is
 * inclusive, as in valuation.py: exactly 30 % under the value is still "Velmi atraktivní".
 */
export function zoneOf(zones: readonly { from: number | null; to: number | null }[], price: number): number {
  return zones.findIndex((z) => (z.from === null || price > z.from) && (z.to === null || price <= z.to));
}

/** The verdict badge's colours: buy green, wait orange, no red. */
export const VERDICT_TONE: Record<Verdict, string> = {
  Kupovat: 'bg-green/20 text-green',
  'Kandidát na nákup': 'bg-green/12 text-green',
  'Watchlist / malá pozice': 'bg-orange/12 text-orange',
  'Příliš těžké': 'bg-orange/12 text-orange',
  Nekupovat: 'bg-red/12 text-red',
};

/** The verdict as a text colour (the watchlist's analysis icon). */
export const VERDICT_TEXT: Record<Verdict, string> = {
  Kupovat: 'text-green',
  'Kandidát na nákup': 'text-green',
  'Watchlist / malá pozice': 'text-orange',
  'Příliš těžké': 'text-orange',
  Nekupovat: 'text-red',
};
