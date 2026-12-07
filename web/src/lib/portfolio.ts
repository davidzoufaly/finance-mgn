import type { Broker, PortfolioData, Trade } from '../../shared/types.ts';
import { fxSymbol } from './yahoo';

/** Index of the last entry dated on or before `date`, else −1. */
const lastIndex = (series: readonly [string, number][], date: string) => {
  let lo = 0;
  let hi = series.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid]![0] <= date) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
};

/** The last close on or before `date` (a weekend gets Friday's). */
export function closeOn(series: [string, number][] | undefined, date: string): number | undefined {
  if (!series) return undefined;
  const i = lastIndex(series, date);
  return i < 0 ? undefined : series[i]![1];
}

/** Kč per unit of `currency` on `date`; NaN when unknown (treated as "no price"). */
export function fxOn(data: PortfolioData, currency: string, date: string): number {
  if (currency === 'CZK') return 1;
  const sym = currency ? fxSymbol(currency) : null;
  return (sym ? closeOn(data.history[sym], date) : undefined) ?? Number.NaN;
}

/** The local calendar day of `d` (toISOString would give yesterday just after midnight). */
export const isoLocal = (d: Date): string => d.toLocaleDateString('sv-SE');

export interface TradeRow extends Trade {
  /** quantity × price in Kč at the trade day's rate */
  amountCzk: number;
  feeCzk: number;
  /** sells: gain in Kč against the Kč cost of the sold shares (buy-day rates) */
  realizedCzk?: number;
  /** sells: gain in the instrument currency against the average price */
  realized?: number;
}

export interface Position {
  /** `${symbol}|${broker}` */
  key: string;
  symbol: string;
  broker: Broker;
  currency: string;
  quantity: number;
  avgPrice: number;
  price?: number;
  previousClose?: number;
  /** Kč cost of the shares held, each buy at its day's rate */
  cost: number;
  costCcy: number;
  value?: number;
  valueCcy?: number;
  dayGain?: number;
  dayPct?: number;
  gain?: number;
  gainPct?: number;
  gainCcy?: number;
  realizedCzk: number;
  /** Kč */
  fees: number;
  trades: TradeRow[];
}

const fin = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n);

/** Price and previous close on `asOf`: the live quote for today, else the history's closes. */
const priceOn = (data: PortfolioData, symbol: string, asOf: string, today: string) => {
  const q = data.quotes[symbol];
  if (asOf >= today && q && fin(q.price)) return { price: q.price, previousClose: fin(q.previousClose) ? q.previousClose : undefined };
  const s = data.history[symbol];
  if (!s) return { price: undefined, previousClose: undefined };
  const i = lastIndex(s, asOf);
  return { price: i < 0 ? undefined : s[i]![1], previousClose: i < 1 ? undefined : s[i - 1]![1] };
};

/**
 * Positions (symbol + broker) on `asOf` from the trades dated by then. Average cost: a sell doesn't
 * change the average; its Kč gain is the proceeds at the sell day's rate minus the Kč cost of the sold
 * shares at their buy-day rates, so currency moves are part of it. `today` decides live quote vs history.
 */
export function buildPositions(
  data: PortfolioData,
  asOf: string,
  today: string,
): { open: Position[]; closed: Position[]; warnings: string[] } {
  const warnings: string[] = [];
  const groups = new Map<string, Trade[]>();
  for (const t of data.trades.filter((x) => x.date <= asOf).toSorted((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
    const key = `${t.symbol}|${t.broker}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const all: Position[] = [];
  for (const [key, trades] of groups) {
    const first = trades[0]!;
    let qty = 0;
    let costCcy = 0;
    let cost = 0;
    let realizedCzk = 0;
    let fees = 0;
    let warned = false;
    const rows: TradeRow[] = trades.map((t) => {
      const fx = fxOn(data, t.currency, t.date);
      const feeFx = t.feeCurrency ? fxOn(data, t.feeCurrency, t.date) : fx;
      const feeCzk = t.fee ? t.fee * feeFx : 0;
      if (Number.isFinite(feeCzk)) fees += feeCzk;
      if (t.side === 'buy') {
        qty += t.quantity;
        costCcy += t.quantity * t.price;
        cost += t.quantity * t.price * fx;
        return { ...t, amountCzk: t.quantity * t.price * fx, feeCzk };
      }
      if (t.quantity > qty && !warned) {
        warnings.push(`${t.symbol}: prodej víc kusů, než je drženo`);
        warned = true;
      }
      const q = Math.min(t.quantity, qty);
      const avg = qty > 0 ? costCcy / qty : 0;
      const share = qty > 0 ? q / qty : 0;
      const realized = (t.price - avg) * q;
      const gainCzk = q * t.price * fx - cost * share;
      if (Number.isFinite(gainCzk)) realizedCzk += gainCzk;
      costCcy -= costCcy * share;
      cost -= cost * share;
      qty -= q;
      return { ...t, amountCzk: q * t.price * fx, feeCzk, realized, realizedCzk: gainCzk };
    });
    const { price, previousClose } = qty > 0 ? priceOn(data, first.symbol, asOf, today) : { price: undefined, previousClose: undefined };
    const fxNow = fxOn(data, first.currency, asOf);
    const priced = fin(price) && Number.isFinite(fxNow);
    const value = priced ? qty * price * fxNow : undefined;
    const p: Position = {
      key,
      symbol: first.symbol,
      broker: first.broker,
      currency: first.currency,
      quantity: qty,
      avgPrice: qty > 0 ? costCcy / qty : 0,
      price,
      previousClose,
      cost,
      costCcy,
      value,
      valueCcy: priced ? qty * price : undefined,
      dayGain: priced && fin(previousClose) ? qty * (price - previousClose) * fxNow : undefined,
      dayPct: priced && fin(previousClose) && previousClose ? price / previousClose - 1 : undefined,
      gain: value !== undefined && Number.isFinite(cost) ? value - cost : undefined,
      gainPct: value !== undefined && Number.isFinite(cost) && cost ? (value - cost) / cost : undefined,
      gainCcy: priced ? qty * price - costCcy : undefined,
      realizedCzk,
      fees,
      trades: rows,
    };
    all.push(p);
  }
  const open = all
    .filter((p) => p.quantity > 0)
    .toSorted((a, b) => (b.value ?? (fin(b.cost) ? b.cost : 0)) - (a.value ?? (fin(a.cost) ? a.cost : 0)));
  const closed = all.filter((p) => p.quantity <= 0);
  return { open, closed, warnings };
}

const sum = (xs: (number | undefined)[]) => xs.reduce<number>((a, x) => (fin(x) ? a + x : a), 0);

/** Portfolio totals in Kč. Positions without a price add their cost but no gain or loss. */
export function portfolioTotals(p: { open: Position[]; closed: Position[] }) {
  const all = [...p.open, ...p.closed];
  const value = sum(p.open.map((x) => x.value));
  const unrealized = sum(p.open.map((x) => x.gain));
  const realized = sum(all.map((x) => x.realizedCzk));
  const fees = sum(all.map((x) => x.fees));
  const spent = sum(all.flatMap((x) => x.trades.filter((t) => t.side === 'buy').map((t) => t.amountCzk + t.feeCzk)));
  const dayGain = sum(p.open.map((x) => x.dayGain));
  const gain = unrealized + realized - fees;
  const byCcy = new Map<string, { value: number; czk: number }>();
  for (const x of p.open) {
    if (x.valueCcy === undefined) continue;
    const c = byCcy.get(x.currency) ?? { value: 0, czk: 0 };
    byCcy.set(x.currency, { value: c.value + x.valueCcy, czk: c.czk + (x.value ?? 0) });
  }
  return {
    value,
    cost: sum(p.open.map((x) => x.cost)),
    unrealized,
    realized,
    fees,
    gain,
    gainPct: spent ? gain / spent : 0,
    dayGain,
    dayPct: value - dayGain ? dayGain / (value - dayGain) : 0,
    byCurrency: [...byCcy]
      .toSorted(([a, x], [b, y]) => (a === 'CZK' ? -1 : b === 'CZK' ? 1 : y.czk - x.czk))
      .map(([currency, v]) => ({ currency, value: v.value })),
  };
}

/** Kč gain of the sells dated in `year`. */
export const realizedInYear = (p: { open: Position[]; closed: Position[] }, year: number): number =>
  sum(
    [...p.open, ...p.closed].flatMap((x) =>
      x.trades.filter((t) => t.side === 'sell' && t.date.startsWith(`${year}-`)).map((t) => t.realizedCzk),
    ),
  );
