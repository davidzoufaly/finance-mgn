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
  /** stock splits, oldest first: [YYYY-MM-DD, new shares per old share] */
  splits: [string, number][];
}

interface ChartJson {
  chart?: {
    result?: {
      meta?: Record<string, unknown>;
      events?: { splits?: Record<string, { date?: number; numerator?: number; denominator?: number }> };
      timestamp?: number[];
      indicators?: { quote?: { close?: (number | null)[] }[] };
    }[] | null;
  };
}

const dayIn = (unix: number, timeZone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(new Date(unix * 1000));

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/**
 * A real share split is a small whole-number ratio (2:1, 3:2, 1:10, 1:100). Yahoo also lists spin-off price
 * adjustments as "splits" (IBM/Kyndryl 1046:1000, PFE/Viatris 1054:1000); those change no share count.
 */
const cleanRatio = (num: number, den: number) => {
  if (!(num > 0 && den > 0) || !Number.isInteger(num) || !Number.isInteger(den)) return false;
  const g = gcd(num, den);
  // reverse splits go up to 1:200; pseudo-splits reduce to large terms (1046:1000 → 523:500)
  return num / g <= 200 && den / g <= 200;
};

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
    splits: Object.values(r.events?.splits ?? {})
      .filter((x) => typeof x.date === 'number' && cleanRatio(Number(x.numerator), Number(x.denominator)))
      .map((x): [string, number] => [dayIn(x.date!, timeZone), Number(x.numerator) / Number(x.denominator)])
      .toSorted((a, b) => a[0].localeCompare(b[0])),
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

/**
 * Yahoo re-adjusts a symbol's whole history after a split: fetched closes then differ from stored ones on
 * the same days. The last stored day is left out — it may have been an intraday price that moved since.
 */
export function splitShifted(stored: Map<string, number>, lastStored: string, fresh: [string, number][]): boolean {
  return fresh.some(([date, close]) => {
    if (date >= lastStored) return false;
    const old = stored.get(date);
    return old !== undefined && Math.abs(close - old) > Math.abs(old) * 0.01;
  });
}

/** A request from a page other than the app itself (localhost / 127.0.0.1); such may not change data. */
export function foreignOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  try {
    const host = new URL(origin).hostname;
    return host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]';
  } catch {
    return true;
  }
}
