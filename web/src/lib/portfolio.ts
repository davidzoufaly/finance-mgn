import type { Broker, CashEvent, PortfolioData, Trade } from '../../shared/types.ts';
import { fxSymbol } from './yahoo';

/** Fractional shares leave float dust (0.1 + 0.2 − 0.3): below a billionth counts as none. */
const snap = (q: number) => (Math.abs(q) < 1e-9 ? 0 : q);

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

/** Trades in the order they happened: day, then time of day, then the order they were saved. */
const byWhen = (a: Trade, b: Trade) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? '') || a.id - b.id;

/** Kč per unit of a trade's currency: the broker's own rate when known (Fio export), else the day's. */
const tradeFx = (data: PortfolioData, t: Trade) =>
  t.fxCzk && t.fxCzk > 0 ? t.fxCzk : fxOn(data, t.currency, t.date);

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
  /** sells: the part of `realizedCzk` that came from the exchange rate */
  realizedFxCzk?: number;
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
  /** Kč cost of the shares sold (each buy at its day's rate), what `realizedCzk` is made on */
  soldCost: number;
  /** `realizedCzk` as a part of `soldCost`; undefined before any sale */
  realizedPct?: number;
  /** of `gain`: what the stock's price did, at today's rate */
  stockGain?: number;
  /** of `gain`: what the exchange rate did since the shares were bought (0 for Kč) */
  fxGain?: number;
  /** of `realizedCzk`: what the exchange rate did */
  realizedFxCzk: number;
  /** what the broker's own rate cost against the market rate that day (Fio's margin), Kč */
  spreadCzk: number;
  /** Kč */
  fees: number;
  trades: TradeRow[];
}

const fin = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n);

/** Price and previous close on `asOf`: the live quote for today, else the history's closes. */
const dayBefore = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * Price on `asOf` (the live quote for today, else that day's close) and the close the day before. The day
 * before is a calendar day, so on a Monday morning before a market opens price and previous close are both
 * Friday's: no move today. The quote's own previous close is only a fallback.
 */
const priceOn = (data: PortfolioData, symbol: string, asOf: string, today: string) => {
  const q = data.quotes[symbol];
  const s = data.history[symbol];
  const prev = closeOn(s, dayBefore(asOf));
  if (asOf >= today && q && fin(q.price))
    return { price: q.price, previousClose: prev ?? (fin(q.previousClose) ? q.previousClose : undefined) };
  return { price: closeOn(s, asOf), previousClose: prev };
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
  for (const t of data.trades
    .filter((x) => x.date <= asOf)
    .toSorted((a, b) => byWhen(a, b))) {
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
    let soldCost = 0;
    let realizedFxCzk = 0;
    let spreadCzk = 0;
    let fees = 0;
    let warned = false;
    const rows: TradeRow[] = trades.map((t) => {
      const fx = tradeFx(data, t);
      const feeFx = !t.feeCurrency || t.feeCurrency === t.currency ? fx : fxOn(data, t.feeCurrency, t.date);
      const feeCzk = t.fee ? t.fee * feeFx : 0;
      if (Number.isFinite(feeCzk)) fees += feeCzk;
      // the broker's rate against the market's: a buy paid more Kč, a sell got fewer
      if (t.fxCzk && t.currency !== 'CZK') {
        const margin = t.quantity * t.price * (t.fxCzk - fxOn(data, t.currency, t.date)) * (t.side === 'buy' ? 1 : -1);
        if (Number.isFinite(margin)) spreadCzk += margin;
      }
      if (t.side === 'buy') {
        qty += t.quantity;
        costCcy += t.quantity * t.price;
        cost += t.quantity * t.price * fx;
        return { ...t, amountCzk: t.quantity * t.price * fx, feeCzk };
      }
      if (t.quantity > qty + 1e-9 && !warned) {
        warnings.push(
          `${t.symbol}: prodáno víc kusů, než bylo koupeno — zbytek počítám s nulovou cenou (např. spin-off)`,
        );
        warned = true;
      }
      // shares sold beyond what was bought (a spin-off) cost nothing: their whole price is gain
      const q = Math.min(t.quantity, qty);
      const avg = qty > 0 ? costCcy / qty : 0;
      const share = qty > 0 ? q / qty : 0;
      const realized = (t.price - avg) * q + t.price * (t.quantity - q);
      const gainCzk = t.quantity * t.price * fx - cost * share;
      if (Number.isFinite(gainCzk)) {
        realizedCzk += gainCzk;
        soldCost += cost * share;
      }
      // currency part: the sold shares' foreign cost at the sell rate against their Kč cost
      const fxPart = t.currency === 'CZK' ? 0 : costCcy * share * fx - cost * share;
      if (Number.isFinite(fxPart)) realizedFxCzk += fxPart;
      costCcy -= costCcy * share;
      cost -= cost * share;
      qty = snap(qty - q);
      if (qty === 0) {
        costCcy = 0;
        cost = 0;
      }
      return { ...t, amountCzk: t.quantity * t.price * fx, feeCzk, realized, realizedCzk: gainCzk, realizedFxCzk: fxPart };
    });
    const { price, previousClose } =
      qty > 0 ? priceOn(data, first.symbol, asOf, today) : { price: undefined, previousClose: undefined };
    const fxNow = fxOn(data, first.currency, asOf);
    const fxPrev = fxOn(data, first.currency, dayBefore(asOf));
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
      // today's change of the value: the price move and the exchange-rate move since yesterday
      dayGain: priced && fin(previousClose) && Number.isFinite(fxPrev) ? qty * (price * fxNow - previousClose * fxPrev) : undefined,
      dayPct:
        priced && fin(previousClose) && previousClose && Number.isFinite(fxPrev)
          ? (price * fxNow) / (previousClose * fxPrev) - 1
          : undefined,
      gain: value !== undefined && Number.isFinite(cost) ? value - cost : undefined,
      gainPct: value !== undefined && Number.isFinite(cost) && cost ? (value - cost) / cost : undefined,
      gainCcy: priced ? qty * price - costCcy : undefined,
      realizedCzk,
      soldCost,
      realizedPct: soldCost > 0 ? realizedCzk / soldCost : undefined,
      // gain = stock part + currency part: (price − avg) × q at today's rate, and the foreign cost re-valued
      stockGain: priced ? (qty * price - costCcy) * fxNow : undefined,
      fxGain: priced && Number.isFinite(cost) ? (first.currency === 'CZK' ? 0 : costCcy * fxNow - cost) : undefined,
      realizedFxCzk,
      spreadCzk,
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

/**
 * Portfolio totals in Kč. Positions without a price add their cost but no gain or loss. `income` is the net
 * cash from dividends, their taxes and fees (see `cashInCzk`); it counts in the total gain.
 */
export function portfolioTotals(p: { open: Position[]; closed: Position[] }, income = 0) {
  const all = [...p.open, ...p.closed];
  // unpriced positions count at cost (as in the chart and the returns), but add no gain
  const pricedValue = sum(p.open.map((x) => x.value));
  const value = sum(p.open.map((x) => x.value ?? (fin(x.cost) ? x.cost : 0)));
  const unrealized = sum(p.open.map((x) => x.gain));
  const realized = sum(all.map((x) => x.realizedCzk));
  const fees = sum(all.map((x) => x.fees));
  const spent = sum(
    all.flatMap((x) => x.trades.filter((t) => t.side === 'buy').map((t) => t.amountCzk + t.feeCzk)),
  );
  const dayGain = sum(p.open.map((x) => x.dayGain));
  const gain = unrealized + realized - fees + income;
  // currency effect: open positions' currency part plus what sells realized from the rate, per currency
  const fxBy = new Map<string, number>();
  for (const x of all) {
    if (x.currency === 'CZK') continue;
    const v = (fin(x.fxGain) && x.quantity > 0 ? x.fxGain : 0) + (fin(x.realizedFxCzk) ? x.realizedFxCzk : 0);
    if (v) fxBy.set(x.currency, (fxBy.get(x.currency) ?? 0) + v);
  }
  const byCcy = new Map<string, { value: number; czk: number }>();
  for (const x of p.open) {
    if (x.valueCcy === undefined) continue;
    const c = byCcy.get(x.currency) ?? { value: 0, czk: 0 };
    byCcy.set(x.currency, { value: c.value + x.valueCcy, czk: c.czk + (x.value ?? 0) });
  }
  const byBrk = new Map<Broker, number>();
  for (const x of p.open) if (fin(x.value)) byBrk.set(x.broker, (byBrk.get(x.broker) ?? 0) + x.value);
  return {
    value,
    cost: sum(p.open.map((x) => x.cost)),
    unrealized,
    realized,
    fees,
    income,
    gain,
    fxEffect: [...fxBy.values()].reduce((a, v) => a + v, 0),
    fxByCurrency: [...fxBy].toSorted(([, a], [, b]) => Math.abs(b) - Math.abs(a)).map(([currency, value]) => ({ currency, value })),
    spread: sum(all.map((x) => x.spreadCzk)),
    gainPct: spent ? gain / spent : 0,
    dayGain,
    dayPct: pricedValue - dayGain ? dayGain / (pricedValue - dayGain) : 0,
    byCurrency: [...byCcy]
      .toSorted(([, x], [, y]) => y.czk - x.czk)
      .map(([currency, v]) => ({ currency, value: v.value, czk: v.czk })),
    /** the open positions' value per broker, Kč, biggest first */
    byBroker: [...byBrk].toSorted(([, x], [, y]) => y - x).map(([broker, czk]) => ({ broker, czk })),
  };
}

/** Kč gain of the sells dated in `year`. */
export const realizedInYear = (p: { open: Position[]; closed: Position[] }, year: number): number =>
  sum(
    [...p.open, ...p.closed].flatMap((x) =>
      x.trades.filter((t) => t.side === 'sell' && t.date.startsWith(`${year}-`)).map((t) => t.realizedCzk),
    ),
  );

// ---------- money flows, value over time, benchmarks ----------

export interface Flow {
  date: string;
  amount: number;
}

/** Dividends, taxes and fees up to `asOf`, each in Kč at its day's rate (unknown currency left out). */
export function cashInCzk(data: PortfolioData, asOf: string): (CashEvent & { amountCzk: number })[] {
  return (data.cash ?? [])
    .filter((c) => c.date <= asOf)
    .map((c) => ({ ...c, amountCzk: c.amount * fxOn(data, c.currency, c.date) }))
    .filter((c) => Number.isFinite(c.amountCzk))
    .toSorted((a, b) => a.date.localeCompare(b.date));
}

/** Net Kč from dividends, taxes and fees dated in `year`. */
export const incomeInYear = (data: PortfolioData, year: number): number =>
  cashInCzk(data, `${year}-12-31`)
    .filter((c) => c.date.startsWith(`${year}-`))
    .reduce((a, c) => a + c.amountCzk, 0);

/**
 * The year's expected net dividends, Kč: what came by `asOf`, plus what is still to come — each payment of
 * last year after the same day (dividend with its tax), scaled by the shares held now against then and
 * at today's rate. A payment that came earlier this year than last year isn't counted twice. Positions
 * without last year's payments (new ones) add nothing: there is nothing to go by.
 */
export function expectedIncomeInYear(data: PortfolioData, year: number, asOf: string): number {
  const received = incomeInYear(data, year) - sum(
    (data.cash ?? []).filter((c) => c.date > asOf && c.date.startsWith(`${year}-`)).map((c) => c.amount * fxOn(data, c.currency, c.date)),
  );
  if (asOf >= `${year}-12-31`) return received;
  const monthDay = asOf.slice(5);
  const last = `${year - 1}`;
  const held = (symbol: string, broker: Broker, date: string) =>
    data.trades
      .filter((t) => t.symbol === symbol && t.broker === broker && t.date <= date)
      .reduce((q, t) => q + (t.side === 'buy' ? t.quantity : -t.quantity), 0);
  // payments (a dividend and its tax on one day) per symbol at a broker
  const pays = new Map<string, Map<string, CashEvent[]>>();
  for (const c of data.cash ?? []) {
    if (!c.symbol || (c.kind !== 'dividend' && c.kind !== 'tax')) continue;
    if (!c.date.startsWith(`${last}-`) && !c.date.startsWith(`${year}-`)) continue;
    const k = `${c.symbol}|${c.broker}`;
    const byDay = pays.get(k) ?? new Map<string, CashEvent[]>();
    byDay.set(c.date, [...(byDay.get(c.date) ?? []), c]);
    pays.set(k, byDay);
  }
  let toCome = 0;
  for (const [k, byDay] of pays) {
    const [symbol, broker] = k.split('|') as [string, Broker];
    const days = [...byDay.keys()].filter((d) => byDay.get(d)?.some((c) => c.kind === 'dividend'));
    // last year's payments still ahead this year: those that no payment of this year (within 45 days of
    // the same day) already stands for, e.g. a December dividend that came in late November
    const shift = (d: string) => Date.parse(`${year}${d.slice(4)}`);
    const came = days.filter((d) => d.startsWith(`${year}-`) && d <= asOf).map((d) => Date.parse(d));
    const ahead = days
      .filter((d) => d.startsWith(`${last}-`))
      .toSorted()
      .filter((d) => {
        const i = came.findIndex((t) => Math.abs(t - shift(d)) <= 45 * 86_400_000);
        if (i >= 0) came.splice(i, 1);
        return i < 0 && d.slice(5) > monthDay;
      });
    const now = held(symbol, broker, asOf);
    if (now <= 0) continue;
    for (const d of ahead) {
      const then = held(symbol, broker, d);
      if (then <= 0) continue;
      const net = sum((byDay.get(d) ?? []).map((c) => c.amount * fxOn(data, c.currency, asOf)));
      toCome += (net * now) / then;
    }
  }
  return received + toCome;
}

/**
 * Kč flows from the investor's side: a buy costs amount + fee (−), a sell brings amount − fee (+).
 * With `income`, dividends (+), their taxes and fees (−) too — money the investor got back.
 */
export function cashFlows(data: PortfolioData, asOf: string, { income = false } = {}): Flow[] {
  const trades = data.trades
    .filter((t) => t.date <= asOf)
    .toSorted((a, b) => byWhen(a, b))
    .map((t) => {
      const fx = tradeFx(data, t);
      const fee = t.fee
        ? t.fee * (!t.feeCurrency || t.feeCurrency === t.currency ? fx : fxOn(data, t.feeCurrency, t.date))
        : 0;
      // a sell of more than was bought (a spin-off) still brings all its money
      const gross = t.quantity * t.price * fx;
      return { date: t.date, amount: t.side === 'buy' ? -(gross + fee) : gross - fee };
    })
    .filter((f) => Number.isFinite(f.amount));
  if (!income) return trades;
  return [...trades, ...cashInCzk(data, asOf).map((c) => ({ date: c.date, amount: c.amountCzk }))].toSorted(
    (a, b) => a.date.localeCompare(b.date),
  );
}

const DAY = 86_400_000;
const yearsBetween = (a: string, b: string) =>
  (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY / 365;

/** Money-weighted yearly return of dated flows; NaN when the flows don't change sign. */
export function xirr(flows: Flow[]): number {
  const fs = flows.filter((f) => f.amount !== 0);
  if (!fs.some((f) => f.amount > 0) || !fs.some((f) => f.amount < 0)) return Number.NaN;
  const t0 = fs.reduce((m, f) => (f.date < m ? f.date : m), fs[0]!.date);
  const ts = fs.map((f) => yearsBetween(t0, f.date));
  const npv = (r: number) => fs.reduce((a, f, i) => a + f.amount / (1 + r) ** ts[i]!, 0);
  const dnpv = (r: number) => fs.reduce((a, f, i) => a - (ts[i]! * f.amount) / (1 + r) ** (ts[i]! + 1), 0);
  let r = 0.1;
  for (let i = 0; i < 50; i++) {
    const d = dnpv(r);
    if (!d) break;
    const next = r - npv(r) / d;
    if (!Number.isFinite(next) || next <= -0.99) break;
    if (Math.abs(next - r) < 1e-10) return next;
    r = next;
  }
  // bisection fallback
  let lo = -0.99;
  let hi = 10;
  if (npv(lo) * npv(hi) > 0) return Number.NaN;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (npv(lo) * npv(mid) <= 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

export const MSCI = 'EUNL.DE';
export const SP500 = 'SXR8.DE';
/** STOXX Europe 600 (Xtrackers 1C, accumulating, EUR) */
export const EUROPE = 'XSX6.DE';

export interface ValuePoint {
  date: string;
  /** Kč */
  value: number;
  msci: number;
  sp500: number;
  europe: number;
  /** net Kč put in so far */
  invested: number;
  /** net Kč received from dividends (− taxes, fees) so far */
  income: number;
}

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** A benchmark's close on `date`; before its history starts, its first close. */
const benchClose = (data: PortfolioData, symbol: string, date: string) => {
  const s = data.history[symbol];
  return closeOn(s, date) ?? s?.[0]?.[1];
};

/**
 * The portfolio's Kč value every `stepDays` from `from` to `to` (always ending on `to`), next to the
 * "same money, same days" benchmarks: every Kč that went into a trade buys the benchmark that day, every
 * Kč that came out sells it (never below zero). Positions without a price count at cost.
 */
export function valueSeries(data: PortfolioData, from: string, to: string, stepDays: 1 | 7): ValuePoint[] {
  const trades = data.trades
    .filter((t) => t.date <= to)
    .toSorted((a, b) => byWhen(a, b));
  // the benchmarks follow the investor's own money in and out: trades and the dividends / taxes / fees
  // (a dividend taken out leaves the benchmark too; one reinvested nets out against its purchase)
  const flows = cashFlows(data, to, { income: true });
  const cash = cashInCzk(data, to);
  let income = 0;
  let ci = 0;
  const held = new Map<string, { symbol: string; currency: string; qty: number; cost: number }>();
  const units = { [MSCI]: 0, [SP500]: 0, [EUROPE]: 0 } as Record<string, number>;
  let invested = 0;
  let ti = 0;
  let fi = 0;
  const out: ValuePoint[] = [];
  const dates: string[] = [];
  for (let d = from; d < to; d = addDays(d, stepDays)) dates.push(d);
  dates.push(to);
  for (const date of dates) {
    for (; ti < trades.length && trades[ti]!.date <= date; ti++) {
      const t = trades[ti]!;
      const key = `${t.symbol}|${t.broker}`;
      const h = held.get(key) ?? { symbol: t.symbol, currency: t.currency, qty: 0, cost: 0 };
      if (t.side === 'buy') {
        h.qty += t.quantity;
        const c = t.quantity * t.price * tradeFx(data, t);
        if (Number.isFinite(c)) h.cost += c;
      } else {
        const q = Math.min(t.quantity, h.qty);
        if (h.qty > 0) h.cost -= h.cost * (q / h.qty);
        h.qty = snap(h.qty - q);
      }
      held.set(key, h);
    }
    for (; fi < flows.length && flows[fi]!.date <= date; fi++) {
      const f = flows[fi]!;
      invested -= f.amount;
      const eur = fxOn(data, 'EUR', f.date);
      for (const b of [MSCI, SP500, EUROPE]) {
        const px = (benchClose(data, b, f.date) ?? Number.NaN) * eur;
        if (!Number.isFinite(px) || px <= 0) continue;
        units[b] = Math.max(0, units[b]! - f.amount / px);
      }
    }
    for (; ci < cash.length && cash[ci]!.date <= date; ci++) income += cash[ci]!.amountCzk;
    let value = 0;
    for (const h of held.values()) {
      if (h.qty <= 0) continue;
      const v = h.qty * (closeOn(data.history[h.symbol], date) ?? Number.NaN) * fxOn(data, h.currency, date);
      value += Number.isFinite(v) ? v : h.cost;
    }
    const eurNow = fxOn(data, 'EUR', date);
    const bench = (b: string) => {
      const v = units[b]! * (benchClose(data, b, date) ?? 0) * eurNow;
      return Number.isFinite(v) ? v : 0;
    };
    out.push({ date, value, msci: bench(MSCI), sp500: bench(SP500), europe: bench(EUROPE), invested, income });
  }
  return out;
}

/**
 * Yearly returns (money-weighted) of the portfolio and of the benchmarks fed the same flows, and
 * how far ahead of each benchmark the portfolio is on `asOf`, in Kč.
 */
export function returns(data: PortfolioData, asOf: string, today: string) {
  // the investor's money in and out, dividends included; the benchmarks got exactly the same flows
  const flows = cashFlows(data, asOf, { income: true });
  const first = flows[0]?.date ?? asOf;
  const end = valueSeries(data, first, asOf, 7).at(-1);
  const pos = buildPositions(data, asOf, today);
  // the live value (quotes) when looking at today; unpriced positions at cost
  const value = [...pos.open].reduce((a, p) => a + (p.value ?? (Number.isFinite(p.cost) ? p.cost : 0)), 0);
  const withEnd = (fs: Flow[], v: number) => (v > 0 ? [...fs, { date: asOf, amount: v }] : fs);
  return {
    pa: xirr(withEnd(flows, value)),
    msciPa: xirr(withEnd(flows, end?.msci ?? 0)),
    sp500Pa: xirr(withEnd(flows, end?.sp500 ?? 0)),
    europePa: xirr(withEnd(flows, end?.europe ?? 0)),
    vsMsci: value - (end?.msci ?? 0),
    vsSp500: value - (end?.sp500 ?? 0),
    vsEurope: value - (end?.europe ?? 0),
  };
}

export interface TradeMark {
  date: string;
  trades: TradeRow[];
}

/** Trades grouped by the chart point they fall into; `value` in tis. Kč, like the chart. */
export function tradeMarks(
  trades: TradeRow[],
  points: ValuePoint[],
): (TradeMark & { x: string; value: number })[] {
  const first = points[0]?.date;
  const last = points.at(-1)?.date;
  if (!first || !last) return [];
  const marks = new Map<string, TradeMark & { x: string; value: number }>();
  for (const t of trades.toSorted((a, b) => a.date.localeCompare(b.date))) {
    if (t.date < first || t.date > last) continue;
    const p = points.find((x) => x.date >= t.date)!;
    const m = marks.get(p.date) ?? {
      date: p.date,
      x: p.date,
      value: p.value / 1000,
      trades: [],
    };
    m.trades.push(t);
    marks.set(p.date, m);
  }
  return [...marks.values()];
}

/**
 * A Fio file with fewer rows, or starting later, than what is stored looks cut short (the export skill
 * fetches year by year; an expired login stops it midway; or an export of only recent months): refuse it
 * rather than replace the history. `what` names the rows: trades, or dividends / taxes / fees.
 */
export function fioImportGuard(
  stored: { count: number; first?: string },
  incoming: { count: number; first?: string },
  what = 'obchodů',
): string | null {
  if (stored.count === 0) return null;
  const later = stored.first && incoming.first && incoming.first > stored.first;
  if (incoming.count >= stored.count && !later) return null;
  const d = (iso?: string) => (iso ? `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}. ${iso.slice(0, 4)}` : '—');
  return `Soubor má ${incoming.count} ${what} od ${d(incoming.first)}, uloženo je ${stored.count} od ${d(stored.first)}. Vypadá neúplný (vypršelo přihlášení?). Stáhni export znovu, nebo ho nahraj s --force.`;
}

/**
 * A line's change over the chart's period, without the money put in or taken out meanwhile: in Kč
 * (end − start − net money in) and in % (Modified Dietz: each deposit counts for the share of the period
 * it was invested). `flows` are the investor's flows (cashFlows with income); the benchmarks get the same.
 */
export function periodChange(points: ValuePoint[], flows: Flow[], key: 'value' | 'msci' | 'sp500' | 'europe'): { abs: number; pct: number } {
  const a = points[0];
  const b = points.at(-1);
  if (!a || !b) return { abs: 0, pct: Number.NaN };
  const net = b.invested - a.invested;
  const abs = b[key] - a[key] - net;
  const span = Date.parse(`${b.date}T00:00:00Z`) - Date.parse(`${a.date}T00:00:00Z`);
  const weighted = flows
    .filter((f) => f.date > a.date && f.date <= b.date)
    .reduce((s, f) => s + (span > 0 ? (Date.parse(`${b.date}T00:00:00Z`) - Date.parse(`${f.date}T00:00:00Z`)) / span : 0) * -f.amount, 0);
  const base = a[key] + weighted;
  return { abs, pct: base > 0 ? abs / base : Number.NaN };
}

/**
 * Where the chart's series starts: a period that reaches back to the first trade starts the day before it,
 * at zero, so the first day's result (buy price vs. close, fees, the broker's margin) is part of the change.
 */
export const seriesStart = (periodStart: string, firstTrade: string): string =>
  periodStart <= firstTrade ? dayBefore(firstTrade) : periodStart;

/**
 * One purchase inside a position: its share of today's move, and what it has gained since it was bought
 * (its shares at today's value against what they cost in Kč, fee included). Sales and positions without a
 * price have none; shares got for free (a spin-off) have no %.
 */
export function lotChange(
  t: Pick<TradeRow, 'side' | 'date' | 'quantity' | 'price' | 'amountCzk' | 'feeCzk'>,
  p: Pick<Position, 'quantity' | 'value' | 'dayGain' | 'dayPct' | 'price' | 'previousClose'>,
  today: string,
): { day: LotMove; total: LotMove } | undefined {
  if (t.side !== 'buy' || p.value === undefined || !(p.quantity > 0)) return undefined;
  const cost = t.amountCzk + t.feeCzk;
  const abs = (t.quantity * p.value) / p.quantity - cost;
  // in the stock's own currency (fees aside: they may be in another one)
  const sinceCcy = p.price !== undefined ? t.quantity * (p.price - t.price) : Number.NaN;
  const total = { abs, pct: cost > 0 ? abs / cost : Number.NaN, ccy: sinceCcy };
  // bought today: its day began at the purchase, not at yesterday's close
  const day =
    t.date === today
      ? total
      : {
          abs: (t.quantity * (p.dayGain ?? 0)) / p.quantity,
          pct: p.dayPct ?? Number.NaN,
          ccy:
            p.price !== undefined && p.previousClose !== undefined
              ? t.quantity * (p.price - p.previousClose)
              : Number.NaN,
        };
  return { day, total };
}

/** a move in Kč, as a share, and in the stock's own currency */
export interface LotMove {
  abs: number;
  pct: number;
  ccy: number;
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** A span of days like the mortgage's "10 r 5 měs." (whole months of 30.44 days), or days when under a month. */
export function daysText(days: number): string {
  const months = Math.floor(days / 30.436875);
  if (months < 1) return `${Math.round(days)} d`;
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y ? `${y} r` : '', m ? `${m} měs.` : ''].filter(Boolean).join(' ');
}

/**
 * How long a position was held, from the first buy to the last sale (YYYY-MM-DD): whole calendar months
 * like the mortgage's "10 r 5 měs.", or days when under a month.
 */
export function heldText(from: string, to: string): string {
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = to.split('-').map(Number) as [number, number, number];
  const months = (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0);
  if (months < 1) return `${daysBetween(from, to)} d`;
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y ? `${y} r` : '', m ? `${m} měs.` : ''].filter(Boolean).join(' ');
}

/**
 * The average holding time in days: closed positions from their first buy to their last sale, open ones
 * from their first buy to `asOf`. Undefined when there is no such position.
 */
export function averageHold(p: { open: Position[]; closed: Position[] }, asOf: string) {
  const avg = (spans: number[]) => (spans.length ? spans.reduce((a, b) => a + b, 0) / spans.length : undefined);
  const firstBuy = (x: Position) => x.trades.find((t) => t.side === 'buy')?.date;
  return {
    closed: avg(
      p.closed.flatMap((x) => {
        const from = firstBuy(x);
        const to = x.trades.findLast((t) => t.side === 'sell')?.date;
        return from && to ? [daysBetween(from, to)] : [];
      }),
    ),
    open: avg(
      p.open.flatMap((x) => {
        const from = firstBuy(x);
        return from && from <= asOf ? [daysBetween(from, asOf)] : [];
      }),
    ),
  };
}

/**
 * The open positions with the biggest gain and the biggest loss in Kč, `n` of each, biggest first. A
 * position is in only one list; one without a price (no gain) is in neither.
 */
export function movers(open: Position[], n = 3) {
  const priced = open.filter((p) => p.gain !== undefined && Number.isFinite(p.gain));
  const byGain = priced.toSorted((a, b) => b.gain! - a.gain!);
  const best = byGain.filter((p) => p.gain! > 0).slice(0, n);
  const worst = byGain
    .toReversed()
    .filter((p) => p.gain! < 0)
    .slice(0, n);
  return { best, worst };
}

/**
 * This year's portfolio numbers, as the Portfolio page's top cards show them, for the Přehled page: the
 * unrealized change without money put in or taken out (Kč and %), dividends, realized gains and the
 * currency effect; and the change since 1. 1. at the end of each month so far (`monthly[i]` = month i + 1;
 * the current month up to `asOf`).
 */
export function portfolioYtd(data: PortfolioData, year: number, asOf: string, today: string) {
  const pos = buildPositions(data, asOf, today);
  const firstTrade = data.trades.reduce((m, x) => (x.date < m ? x.date : m), asOf);
  const points = valueSeries(data, seriesStart(`${year}-01-01`, firstTrade), asOf, 1);
  const flows = cashFlows(data, asOf, { income: true });
  const fxNow = portfolioTotals(pos, 0).fxEffect;
  const fxStart = portfolioTotals(buildPositions(data, `${year - 1}-12-31`, today), 0).fxEffect;
  const monthly: number[] = [];
  for (let m = 1; m <= 12; m++) {
    const end = new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
    const until = end < asOf ? end : asOf;
    const last = points.findLastIndex((p) => p.date <= until);
    if (last > 0) monthly.push(periodChange(points.slice(0, last + 1), flows, 'value').pct);
    if (end >= asOf) break;
  }
  return {
    unrealized: periodChange(points, flows, 'value'),
    dividends: incomeInYear(data, year),
    realized: realizedInYear(pos, year),
    fx: fxNow - fxStart,
    monthly,
  };
}

export interface PositionIncome {
  /** dividends received, Kč (each at its day's rate) */
  dividends: number;
  /** withholding tax on them, Kč (negative) */
  tax: number;
  /** broker fees and other cash tied to the holding (ADR fees, spin-off cash), Kč */
  other: number;
  /** all of it together: what the holding paid out after tax */
  net: number;
}

/** What each holding (`${symbol}|${broker}`, as `Position.key`) paid out by `asOf`: dividends, tax and other cash. */
export function incomeByPosition(data: PortfolioData, asOf: string): Map<string, PositionIncome> {
  const out = new Map<string, PositionIncome>();
  for (const c of cashInCzk(data, asOf)) {
    if (!c.symbol) continue;
    const key = `${c.symbol}|${c.broker}`;
    const r = out.get(key) ?? { dividends: 0, tax: 0, other: 0, net: 0 };
    if (c.kind === 'dividend') r.dividends += c.amountCzk;
    else if (c.kind === 'tax') r.tax += c.amountCzk;
    else r.other += c.amountCzk;
    r.net += c.amountCzk;
    out.set(key, r);
  }
  return out;
}

export interface AllTimeHigh {
  price: number;
  /** YYYY-MM-DD */
  date: string;
}

/**
 * A symbol's all-time high on `asOf` and its day: the highest daily close up to that day (or today's price,
 * when higher). Closes, not intraday highs. undefined when no price is known.
 */
export function allTimeHigh(
  data: PortfolioData,
  symbol: string,
  asOf: string,
  price?: number,
): AllTimeHigh | undefined {
  const earlier = data.earlierHigh?.[symbol];
  let high: AllTimeHigh | undefined = earlier ? { date: earlier[0], price: earlier[1] } : undefined;
  for (const [date, close] of data.history[symbol] ?? []) {
    if (date > asOf) break;
    if (Number.isFinite(close) && (high === undefined || close > high.price)) high = { date, price: close };
  }
  if (price !== undefined && Number.isFinite(price) && (high === undefined || price > high.price))
    high = { date: asOf, price };
  return high;
}

/** An open position, possibly held at more than one broker: `brokers` lists them (one for an ordinary row). */
export type MergedPosition = Position & { brokers: Broker[] };

const sumOf = (ps: Position[], k: keyof Position): number | undefined => {
  let total = 0;
  for (const p of ps) {
    const v = p[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
    total += v;
  }
  return total;
};

/**
 * One row per symbol: a stock held at several brokers (BRK-B at Fio and at T212) becomes one position, its
 * shares, costs and gains added up and its trades listed together. Its key is `${symbol}|*`.
 */
export function mergeBrokers(open: Position[]): MergedPosition[] {
  const bySymbol = new Map<string, Position[]>();
  for (const p of open) bySymbol.set(p.symbol, [...(bySymbol.get(p.symbol) ?? []), p]);
  return [...bySymbol.values()].map((ps): MergedPosition => {
    const [first] = ps as [Position, ...Position[]];
    if (ps.length === 1) return { ...first, brokers: [first.broker] };
    const quantity = ps.reduce((a, p) => a + p.quantity, 0);
    const cost = ps.reduce((a, p) => a + p.cost, 0);
    const costCcy = ps.reduce((a, p) => a + p.costCcy, 0);
    const soldCost = ps.reduce((a, p) => a + p.soldCost, 0);
    const realizedCzk = ps.reduce((a, p) => a + p.realizedCzk, 0);
    const value = sumOf(ps, 'value');
    const dayGain = sumOf(ps, 'dayGain');
    const gain = value === undefined ? undefined : value - cost;
    return {
      ...first,
      key: `${first.symbol}|*`,
      brokers: ps.map((p) => p.broker),
      quantity,
      avgPrice: quantity > 0 ? costCcy / quantity : 0,
      cost,
      costCcy,
      value,
      valueCcy: sumOf(ps, 'valueCcy'),
      dayGain,
      // the same move for every lot: any part's % is the whole's
      dayPct: first.dayPct,
      gain,
      gainPct: gain !== undefined && cost ? gain / cost : undefined,
      gainCcy: sumOf(ps, 'gainCcy'),
      realizedCzk,
      soldCost,
      realizedPct: soldCost > 0 ? realizedCzk / soldCost : undefined,
      stockGain: sumOf(ps, 'stockGain'),
      fxGain: sumOf(ps, 'fxGain'),
      realizedFxCzk: ps.reduce((a, p) => a + p.realizedFxCzk, 0),
      spreadCzk: ps.reduce((a, p) => a + p.spreadCzk, 0),
      fees: ps.reduce((a, p) => a + p.fees, 0),
      trades: ps
        .flatMap((p) => p.trades)
        .toSorted((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? '') || a.id - b.id),
    };
  });
}

/** What the brokers' parts of a merged position paid out, added up; undefined when none paid anything. */
export function mergeIncome(
  income: Map<string, PositionIncome> | undefined,
  p: MergedPosition,
): PositionIncome | undefined {
  const parts = p.brokers.map((b) => income?.get(`${p.symbol}|${b}`)).filter((x): x is PositionIncome => !!x);
  if (parts.length === 0) return undefined;
  const add = (k: keyof PositionIncome) => parts.reduce((a, x) => a + x[k], 0);
  return { dividends: add('dividends'), tax: add('tax'), other: add('other'), net: add('net') };
}
