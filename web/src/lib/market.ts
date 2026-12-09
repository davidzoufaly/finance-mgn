/**
 * The market strip on the Portfolio page: a few indexes, Bitcoin and gold, with today's move. `future`: what
 * to show while the market is closed (Yahoo has futures only for the S&P 500 and the Nasdaq 100; gold is a future already,
 * Bitcoin never closes).
 */
export const MARKETS: readonly {
  symbol: string;
  name: string;
  short: string;
  future?: { symbol: string; name: string };
  /** where the daily closes come from when Yahoo keeps none: the Prague exchange's own index name */
  pse?: string;
}[] = [
  {
    symbol: '^GSPC',
    name: 'S&P 500',
    short: 'S&P',
    future: { symbol: 'ES=F', name: 'S&P 500 futures (E-mini)' },
  },
  // the Nasdaq 100, not the Composite: its E-mini future follows the 100
  {
    symbol: '^NDX',
    name: 'Nasdaq 100',
    short: 'NDX',
    future: { symbol: 'NQ=F', name: 'Nasdaq 100 futures (E-mini)' },
  },
  // the broad European market (600 firms, 17 countries), not one country's index
  { symbol: '^STOXX', name: 'STOXX Europe 600', short: 'STOXX' },
  { symbol: 'FPXAA.PR', name: 'PX', short: 'PX', pse: 'PX' },
  { symbol: '^990100-USD-STRD', name: 'MSCI World', short: 'MSCI' },
  { symbol: 'BTC-USD', name: 'Bitcoin', short: 'BTC' },
  { symbol: 'GC=F', name: 'Zlato', short: 'Zlato' },
];

export interface MarketQuote {
  symbol: string;
  name: string;
  /** for the narrow strip: "S&P", "MSCI", "BTC" */
  short?: string;
  /** the last price, in index points (Bitcoin and gold in US$) */
  price: number;
  /** the previous session's close: today's change is against it */
  previousClose: number;
  /** price / previousClose − 1 */
  changePct: number;
  currency?: string;
  /** today's (the last session's) prices, oldest first, every few minutes */
  points: number[];
  /** inside its regular trading hours now; unknown (undefined) when Yahoo didn't say */
  open?: boolean;
  /** this is the market's future, shown while the market is closed */
  future?: boolean;
  /** the index's (not the future's) change over 3 / 6 months, this year and a year */
  returns?: MarketReturns;
}

/** A Yahoo intraday chart (interval=5m, range=1d) as a market quote; null when it has no price. */
export function parseIntraday(
  json: unknown,
  symbol: string,
  name: string,
  now = Date.now(),
): MarketQuote | null {
  const r = (json as { chart?: { result?: unknown[] } })?.chart?.result?.[0] as
    | {
        meta?: {
          regularMarketPrice?: number;
          chartPreviousClose?: number;
          previousClose?: number;
          currency?: string;
          currentTradingPeriod?: { regular?: { start?: number; end?: number } };
        };
        indicators?: { quote?: { close?: (number | null)[] }[] };
      }
    | undefined;
  const meta = r?.meta;
  const points = (r?.indicators?.quote?.[0]?.close ?? []).filter(
    (x): x is number => typeof x === 'number' && Number.isFinite(x),
  );
  const price = meta?.regularMarketPrice ?? points.at(-1);
  const previousClose = meta?.chartPreviousClose ?? meta?.previousClose;
  if (typeof price !== 'number' || !Number.isFinite(price)) return null;
  // the regular session Yahoo gives, in seconds: the market is open between its start and end
  const regular = meta?.currentTradingPeriod?.regular;
  const open =
    typeof regular?.start === 'number' && typeof regular.end === 'number'
      ? now >= regular.start * 1000 && now < regular.end * 1000
      : undefined;
  const prev = typeof previousClose === 'number' && previousClose > 0 ? previousClose : Number.NaN;
  return {
    symbol,
    name,
    price,
    previousClose: prev,
    changePct: price / prev - 1,
    ...(meta?.currency ? { currency: meta.currency } : {}),
    points,
    ...(open === undefined ? {} : { open }),
  };
}

export interface MarketReturns {
  m3?: number;
  m6?: number;
  ytd?: number;
  y1?: number;
}

const shiftMonths = (iso: string, months: number) => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  // the same day `months` back, or the month's last day when it has no such day (31. 5. − 3 m = 28./29. 2.)
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
};

/**
 * How a market did over 3 and 6 months, this year and a year, from its daily closes ([YYYY-MM-DD, close],
 * oldest first) to `price`: against the last close on or before the start (YTD: the last close of last year).
 * A period the closes don't reach back to is left out.
 */
export function periodReturns(closes: [string, number][], price: number, today: string): MarketReturns {
  const from = (start: string) => {
    const c = closes.findLast(([d]) => d <= start);
    return c && c[1] > 0 && Number.isFinite(price) ? price / c[1] - 1 : undefined;
  };
  const out: MarketReturns = {};
  const set = (k: keyof MarketReturns, v: number | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  set('m3', from(shiftMonths(today, -3)));
  set('m6', from(shiftMonths(today, -6)));
  set('ytd', from(`${Number(today.slice(0, 4)) - 1}-12-31`));
  set('y1', from(shiftMonths(today, -12)));
  return out;
}

/** The day (YYYY-MM-DD) in Prague of a time in ms. */
const pragueDay = (ms: number) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });

/**
 * The Prague Stock Exchange's index chart (pse.cz/api/index-chart?indexName=PX: `data.value` is
 * [ms, close][], one a day, oldest first) as daily closes [YYYY-MM-DD, close]; empty when it isn't one.
 */
export function parsePseIndex(json: unknown): [string, number][] {
  const v = (json as { data?: { value?: unknown } })?.data?.value;
  if (!Array.isArray(v)) return [];
  return v.flatMap((x): [string, number][] =>
    Array.isArray(x) && typeof x[0] === 'number' && typeof x[1] === 'number' && Number.isFinite(x[1])
      ? [[pragueDay(x[0]), x[1]]]
      : [],
  );
}
