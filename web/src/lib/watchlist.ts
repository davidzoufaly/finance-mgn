import type { PortfolioData, Quote, SymbolProfile, WatchAction, WatchItem } from '../../shared/types';
import { buildPositions, type Position } from './portfolio';

export const ACTION_LABEL: Record<WatchAction, string> = {
  sell: 'Prodat',
  reduce: 'Snížit',
  accumulate: 'Přikoupit',
  buy: 'Koupit',
};

const TICKER = /^[A-Za-z0-9.^=-]{1,20}$/;

/**
 * The Yahoo symbol in what was pasted: a Yahoo Finance quote link (any country's site, e.g.
 * `https://uk.finance.yahoo.com/quote/BMW.DE?p=BMW.DE`) or a bare ticker. Upper case; null when it is neither.
 */
export function parseYahooSymbol(input: string): string | null {
  const text = input.trim();
  if (TICKER.test(text)) return text.toUpperCase();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.hostname !== 'yahoo.com' && !url.hostname.endsWith('.yahoo.com')) return null;
  const [, first, second] = url.pathname.split('/');
  if (first !== 'quote' || !second) return null;
  const symbol = decodeURIComponent(second);
  return TICKER.test(symbol) ? symbol.toUpperCase() : null;
}

/** The action a new item starts with: more of what is held, a first buy of what is not. */
export const defaultAction = (held: boolean): WatchAction => (held ? 'accumulate' : 'buy');

export interface WatchRow {
  item: WatchItem;
  name?: string;
  sector?: string;
  price?: number;
  currency?: string;
  /** today's move as a fraction (0.1 = +10 %) */
  dayChange?: number;
  /** shares held now, all brokers together */
  heldQty: number;
  /** Kč value of what is held; undefined when nothing is (or no price is known) */
  heldValue?: number;
  /** the same value in the stock's own currency (`heldCurrency`); undefined when nothing is held or unpriced */
  heldValueCcy?: number;
  /** average buy price of the shares held (all brokers, weighted by shares), in `heldCurrency` */
  heldAvg?: number;
  heldCurrency?: string;
  /** today's price against `heldAvg` as a fraction (0.1 = 10 % above it); undefined when nothing is held */
  vsAvg?: number;
  /** unrealized gain of what is held, Kč, and as a part of its Kč cost */
  heldGain?: number;
  heldGainPct?: number;
  /** dates of the buys (all brokers), oldest first */
  buys: string[];
  /** dates of the sells of the shares still held (all brokers), oldest first */
  sells: string[];
  /** selling or reducing a stock that isn't held */
  warn: boolean;
}

/** Dates of the buys or sells in these positions, all brokers, oldest first. */
const tradeDates = (held: Position[], side: 'buy' | 'sell'): string[] =>
  held
    .flatMap((p) => p.trades ?? [])
    .filter((t) => t.side === side)
    .map((t) => t.date)
    .toSorted();

/** Gain over the positions held, when every one of them has a price. */
function gainOf(held: Position[]): { heldGain?: number; heldGainPct?: number } {
  if (held.length === 0 || held.some((p) => p.gain === undefined)) return {};
  const gain = held.reduce((s, p) => s + (p.gain ?? 0), 0);
  const cost = held.reduce((s, p) => s + p.cost, 0);
  return { heldGain: gain, heldGainPct: cost > 0 ? gain / cost : undefined };
}

/** Watchlist items with what the page shows next to them, split into the tab's three lists. */
export function watchRows(
  items: WatchItem[],
  open: Position[],
  quotes: Record<string, Quote>,
  profiles: Record<string, SymbolProfile>,
): { active: WatchRow[]; passive: WatchRow[]; done: WatchRow[] } {
  const row = (item: WatchItem): WatchRow => {
    const held = open.filter((p) => p.symbol === item.symbol);
    const heldQty = held.reduce((s, p) => s + p.quantity, 0);
    const values = held.map((p) => p.value).filter((v): v is number => typeof v === 'number');
    const q = quotes[item.symbol];
    const price = q && Number.isFinite(q.price) ? q.price : undefined;
    const prev = q?.previousClose;
    const profile = profiles[item.symbol];
    const heldAvg = heldQty > 0 ? held.reduce((s, p) => s + p.avgPrice * p.quantity, 0) / heldQty : undefined;
    return {
      item,
      name: profile?.name,
      sector: profile?.sector,
      price,
      currency: q?.currency,
      dayChange:
        price !== undefined && prev !== undefined && Number.isFinite(prev) && prev > 0
          ? price / prev - 1
          : undefined,
      heldQty,
      heldValue: heldQty > 0 && values.length ? values.reduce((s, v) => s + v, 0) : undefined,
      heldValueCcy:
        heldQty > 0 && held.every((p) => typeof p.valueCcy === 'number' && Number.isFinite(p.valueCcy))
          ? held.reduce((s, p) => s + (p.valueCcy ?? 0), 0)
          : undefined,
      heldAvg,
      vsAvg:
        price !== undefined && heldAvg !== undefined && heldAvg > 0 && q?.currency === held[0]?.currency
          ? price / heldAvg - 1
          : undefined,
      heldCurrency: held[0]?.currency,
      ...gainOf(held),
      buys: tradeDates(held, 'buy'),
      sells: tradeDates(held, 'sell'),
      warn: (item.action === 'sell' || item.action === 'reduce') && heldQty === 0,
    };
  };
  const openItems = items.filter((i) => i.doneAt === null);
  return {
    active: openItems
      .filter((i) => i.active)
      .toSorted((a, b) => a.position - b.position || a.id - b.id)
      .map(row),
    passive: openItems.filter((i) => !i.active).map(row),
    done: items
      .filter((i) => i.doneAt !== null)
      .toSorted((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? '') || b.id - a.id)
      .map(row),
  };
}

/** The tab's lists from the portfolio payload. Holdings are today's: the page's year picker doesn't apply. */
export const watchlistView = (data: PortfolioData, today: string) =>
  watchRows(data.watchlist ?? [], buildPositions(data, today, today).open, data.quotes, data.profiles ?? {});
