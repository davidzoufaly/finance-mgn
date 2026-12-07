/** One symbol's data from Yahoo's v8 chart endpoint, as we use it. Prices in the instrument currency. */
export interface ChartData {
  symbol: string;
  currency: string;
  /** 100 for GBp (pence) quotes, else 1 */
  priceDivisor: number;
  price: number;
  previousClose: number;
  /** ascending [YYYY-MM-DD, close] */
  closes: [string, number][];
}

interface ChartJson {
  chart?: {
    result?: {
      meta?: Record<string, unknown>;
      timestamp?: number[];
      indicators?: { quote?: { close?: (number | null)[] }[] };
    }[] | null;
  };
}

const dayIn = (unix: number, timeZone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(new Date(unix * 1000));

/**
 * Reads a chart response. Bars are dated by the exchange's own day (its time zone, so summer time is
 * right). The previous close is the last daily close before the day of the current price — the meta's
 * `chartPreviousClose` is the close before the requested range, often a month or years old.
 */
export function parseChart(json: unknown): ChartData | null {
  const r = (json as ChartJson)?.chart?.result?.[0];
  const meta = r?.meta;
  if (!r || !meta || typeof meta.regularMarketPrice !== 'number') return null;
  const timeZone = typeof meta.exchangeTimezoneName === 'string' ? meta.exchangeTimezoneName : 'UTC';
  const pence = meta.currency === 'GBp';
  const div = pence ? 100 : 1;
  const raw = r.indicators?.quote?.[0]?.close ?? [];
  const closes: [string, number][] = [];
  (r.timestamp ?? []).forEach((t, i) => {
    const c = raw[i];
    if (typeof c === 'number' && Number.isFinite(c)) closes.push([dayIn(t, timeZone), c / div]);
  });
  const today = typeof meta.regularMarketTime === 'number' ? dayIn(meta.regularMarketTime, timeZone) : undefined;
  const before = today ? closes.findLast(([d]) => d < today) : undefined;
  const fallback = typeof meta.previousClose === 'number' ? meta.previousClose / div : Number.NaN;
  return {
    symbol: String(meta.symbol ?? ''),
    currency: pence ? 'GBP' : String(meta.currency ?? ''),
    priceDivisor: div,
    price: meta.regularMarketPrice / div,
    previousClose: before ? before[1] : fallback,
    closes,
  };
}

/** Yahoo's symbol for a currency's rate in Kč; none for Kč itself. */
export const fxSymbol = (currency: string): string | null => (currency === 'CZK' ? null : `${currency}CZK=X`);

const MIN = 60_000;

/**
 * Whether to ask Yahoo for a symbol now: its quote is older than 15 minutes, and it isn't in a back-off
 * after a failed attempt (15 minutes) or after Yahoo said it doesn't know it (a day).
 */
export function needsFetch(
  s: { fetchedAt?: string; attemptAt?: string; attempt?: 'failed' | 'unknown' },
  now: number,
): boolean {
  if (s.attemptAt && s.attempt) {
    const wait = s.attempt === 'unknown' ? 24 * 60 * MIN : 15 * MIN;
    if (now - Date.parse(s.attemptAt) < wait) return false;
  }
  return !s.fetchedAt || now - Date.parse(s.fetchedAt) > 15 * MIN;
}
