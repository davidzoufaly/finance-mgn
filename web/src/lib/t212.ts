import type { CashEvent, Trade } from '../../shared/types.ts';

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
export function t212Error(status: number, body: string, path = ''): string {
  if (status === 401) return 'Trading 212 odmítl klíč (zkontroluj T212_API_KEY a T212_API_SECRET).';
  if (status === 403) {
    // the body names the scope ("Scope( portfolio ) missing…"); else the endpoint tells which one it needs
    const scope =
      /Scope\(\s*([^)\s]+)\s*\)/.exec(body)?.[1] ??
      (path.includes('/history/orders') ? 'history:orders' : path.includes('/account/') ? 'account' : path.includes('/positions') ? 'portfolio' : undefined);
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
const pragueTime = (iso: string) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(
    new Date(iso),
  );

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
    // London quotes in pence (GBX / GBp), like Yahoo's; keep everything in pounds
    const rawCurrency = order.instrument?.currency ?? '';
    const pence = rawCurrency === 'GBX' || rawCurrency === 'GBp';
    const price = Number(fill.price) / (pence ? 100 : 1);
    if (!(quantity > 0) || !Number.isFinite(price)) continue;
    const taxes = fill.walletImpact?.taxes ?? [];
    const feeCurrency = taxes[0]?.currency ?? '';
    const fee = taxes.filter((t) => t.currency === feeCurrency).reduce((a, t) => a + Math.abs(Number(t.quantity) || 0), 0);
    out.push({
      source: 't212',
      broker: 't212',
      symbol: order.ticker ?? order.instrument?.ticker ?? '',
      date: pragueDay(fill.filledAt),
      time: pragueTime(fill.filledAt),
      side: order.side === 'SELL' ? 'sell' : 'buy',
      quantity,
      price,
      currency: pence ? 'GBP' : rawCurrency,
      fee,
      feeCurrency,
      feeEstimated: false,
      externalKey: `fill:${fill.id}`,
    });
  }
  return out;
}

/** T212 trades carry the T212 ticker; give them their Yahoo symbol (when known) so prices and charts work. */
export function applyMapping(
  trades: Trade[],
  instruments: { ticker: string; yahoo: string | null }[],
): { trades: Trade[]; unmapped: string[] } {
  const map = new Map(instruments.map((i) => [i.ticker, i.yahoo]));
  const unmapped = new Set<string>();
  const out = trades.map((t) => {
    if (t.source !== 't212') return t;
    const y = map.get(t.symbol);
    if (!y) {
      unmapped.add(t.symbol);
      return t;
    }
    return { ...t, symbol: y };
  });
  return { trades: out, unmapped: [...unmapped] };
}

/** Warnings where Trading 212's own quantity differs from what its trades add up to (a split, a transfer…). */
export function reconcile(
  positions: { symbol: string; broker: string; quantity: number }[],
  t212: { ticker: string; quantity: number }[],
  instruments: { ticker: string; name: string; yahoo: string | null }[],
): string[] {
  const fmt = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 6 });
  const symbolOf = (ticker: string) => instruments.find((i) => i.ticker === ticker)?.yahoo ?? ticker;
  const nameOf = (symbol: string) =>
    instruments.find((i) => (i.yahoo ?? i.ticker) === symbol)?.name || instruments.find((i) => i.ticker === symbol)?.name || symbol;
  // T212's own quantities, and the app's open T212 holdings T212 doesn't list (counted as 0 there)
  const theirs = new Map(t212.map((p) => [symbolOf(p.ticker), p.quantity]));
  const mine = new Map(positions.filter((x) => x.broker === 't212').map((x) => [x.symbol, x.quantity]));
  const symbols = new Set([...theirs.keys(), ...[...mine].filter(([, q]) => q > 1e-6).map(([s]) => s)]);
  return [...symbols].flatMap((s) => {
    const a = theirs.get(s) ?? 0;
    const b = mine.get(s) ?? 0;
    return Math.abs(a - b) > 1e-6 ? [`${nameOf(s)}: Trading 212 drží ${fmt.format(a)} ks, z obchodů vychází ${fmt.format(b)} ks`] : [];
  });
}

interface DividendJson {
  ticker?: string;
  amount?: number;
  currency?: string;
  paidOn?: string;
  reference?: string;
  type?: string;
}

/**
 * T212 dividend history as cash (in the account currency; with automatic reinvestment the matching
 * purchase is an order). Interest comes in as `other`. Keyed by T212's reference, else by its contents.
 */
export function dividendsToCash(items: unknown[]): (Omit<CashEvent, 'id'> & { externalKey: string })[] {
  const out: (Omit<CashEvent, 'id'> & { externalKey: string })[] = [];
  for (const d of items as DividendJson[]) {
    const amount = Number(d?.amount);
    if (!d?.paidOn || !Number.isFinite(amount) || amount === 0) continue;
    out.push({
      source: 't212',
      broker: 't212',
      symbol: d.ticker ?? '',
      date: pragueDay(d.paidOn),
      kind: /INTEREST/i.test(d.type ?? '') ? 'other' : 'dividend',
      amount,
      currency: d.currency ?? '',
      externalKey: d.reference ? `div:${d.reference}` : `div:${d.ticker}:${d.paidOn}:${amount}`,
    });
  }
  return out;
}
