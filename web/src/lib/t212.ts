import type { Trade } from '../../shared/types.ts';

/** Trading 212 helpers that need no network: ticker mapping, trades from order history, messages. */

/** The Yahoo symbol a T212 ticker most likely is: `AAPL_US_EQ` → AAPL, `VWCEd_EQ` → VWCE.DE, `EWGl_EQ` → EWG.L. */
export function guessYahooSymbol(t212Ticker: string): string | null {
  const us = /^(.+)_US_EQ$/.exec(t212Ticker);
  if (us) return us[1]!;
  const eu = /^(.+?)([ld])_EQ$/.exec(t212Ticker);
  if (eu) return `${eu[1]}${eu[2] === 'l' ? '.L' : '.DE'}`;
  return null;
}

/** Of Yahoo's candidates, the one quoted in the instrument's currency; the ticker-based guess wins ties. */
export function pickYahooSymbol(
  t212Ticker: string,
  currency: string,
  candidates: { symbol: string; currency: string }[],
): string | null {
  const ok = candidates.filter((c) => c.currency === currency);
  const guess = guessYahooSymbol(t212Ticker);
  return ok.find((c) => c.symbol === guess)?.symbol ?? ok[0]?.symbol ?? null;
}

/** A Trading 212 error in words the user can act on. */
export function t212Error(status: number, body: string): string {
  if (status === 401) return 'Trading 212 odmítl klíč (zkontroluj T212_API_KEY a T212_API_SECRET).';
  if (status === 403) {
    const scope = /Scope\(\s*([^)\s]+)\s*\)/.exec(body)?.[1];
    if (scope) return `Klíči chybí oprávnění „${scope}“.`;
  }
  if (status === 429) return 'Trading 212 omezuje počet dotazů, zkus to za minutu.';
  return `Trading 212: HTTP ${status}`;
}

interface HistoricalOrder {
  order?: { status?: string; side?: string; ticker?: string; instrument?: { ticker?: string; currency?: string } };
  fill?: {
    id?: number;
    filledAt?: string;
    price?: number;
    quantity?: number;
    walletImpact?: { taxes?: { quantity?: number; currency?: string }[] };
  };
}

const pragueDay = (iso: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague' }).format(new Date(iso));

/**
 * Filled orders from T212's order history as trades (symbol = the T212 ticker, mapped to Yahoo later).
 * Fee = the fill's taxes and fees, in their currency; the day is the Prague calendar day of the fill.
 */
export function fillsToTrades(items: unknown[]): (Omit<Trade, 'id'> & { externalKey: string })[] {
  const out: (Omit<Trade, 'id'> & { externalKey: string })[] = [];
  for (const raw of items as HistoricalOrder[]) {
    const { order, fill } = raw ?? {};
    if (!order || !fill || fill.id === undefined || !fill.filledAt) continue;
    if (order.status !== 'FILLED' && order.status !== 'PARTIALLY_FILLED') continue;
    const quantity = Math.abs(Number(fill.quantity));
    const price = Number(fill.price);
    if (!(quantity > 0) || !Number.isFinite(price)) continue;
    const taxes = fill.walletImpact?.taxes ?? [];
    const feeCurrency = taxes[0]?.currency ?? '';
    const fee = taxes.filter((t) => t.currency === feeCurrency).reduce((a, t) => a + Math.abs(Number(t.quantity) || 0), 0);
    out.push({
      source: 't212',
      broker: 't212',
      symbol: order.ticker ?? order.instrument?.ticker ?? '',
      date: pragueDay(fill.filledAt),
      side: order.side === 'SELL' ? 'sell' : 'buy',
      quantity,
      price,
      currency: order.instrument?.currency ?? '',
      fee,
      feeCurrency,
      feeEstimated: false,
      externalKey: `fill:${fill.id}`,
    });
  }
  return out;
}
