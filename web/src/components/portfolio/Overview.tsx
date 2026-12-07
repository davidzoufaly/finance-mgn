import { useMemo, useState } from 'react';
import type { PortfolioData } from '../../../shared/types.ts';
import { type Bar, ChartBox, type DateEvent, DateLines, Pie, type SeriesRow } from '@/components/charts';
import { Hint } from '@/components/ui/hint';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { fczk, fmoney, fpct, signed } from '@/lib/format';
import {
  buildPositions,
  cashFlows,
  fxOn,
  cashInCzk,
  periodChange,
  seriesStart,
  incomeInYear,
  portfolioTotals,
  realizedInYear,
  returns,
  tradeMarks,
  type TradeRow,
  valueSeries,
} from '@/lib/portfolio';
import { exposure } from '@/lib/profiles';
import { reconcile } from '@/lib/t212';
import { Hero, SmallKpis, Tile } from '../widgets';
import { type HeatTile, Heatmap, HeatTiles } from './Heatmap';
import { Positions } from './Positions';

export type Range = '1m' | '3m' | '6m' | 'ytd' | '1r' | '3r' | '5r' | 'vse';
/** chart periods, as months back from the day shown; YTD from 1. 1., Vše from the first trade (months 0) */
const RANGES: { id: Range; label: string; months: number }[] = [
  { id: '1m', label: '1M', months: 1 },
  { id: '3m', label: '3M', months: 3 },
  { id: '6m', label: '6M', months: 6 },
  { id: 'ytd', label: 'YTD', months: 0 },
  { id: '1r', label: '1R', months: 12 },
  { id: '3r', label: '3R', months: 36 },
  { id: '5r', label: '5R', months: 60 },
  { id: 'vse', label: 'Vše', months: 0 },
];
/** the benchmarks follow the same money in and out (dividends taken out included), so the line is just the value */
const PORTFOLIO = 'Portfolio';
const SERIES = [PORTFOLIO, 'MSCI World', 'S&P 500'];
/** the benchmark lines can be switched off in the legend; the choice is remembered in this browser */
const INDEXES = ['MSCI World', 'S&P 500'];
const HIDDEN_KEY = 'portfolio.hiddenIndexes';
const TRADES_KEY = 'portfolio.hideTrades';

const when = new Intl.DateTimeFormat('cs-CZ', {
  day: 'numeric',
  month: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const toneText = (n: number) => (n > 0 ? 'text-green' : n < 0 ? 'text-red' : '');
const pct = (n: number) => (Number.isFinite(n) ? signed(fpct(n), n) : '—');
/** a difference of two percentages, in percentage points */
const pp = (n: number) => (Number.isFinite(n) ? signed(fpct(n).replace(/\s*%$/, '\u00a0p.\u00a0b.'), n) : '—');
/** `iso` n months earlier, the day clamped to the month's end (31. 3. − 1 month → 28. 2.) */
const monthsBefore = (iso: string, n: number) => {
  const idx = Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1 - n;
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(Number(iso.slice(8, 10)), last)).padStart(2, '0')}`;
};

/** "3. 11. 2026 · nákup GOOG 7 ks · 293,68 US$" */
/**
 * Trade marks: colours none of the lines use (blue portfolio, orange MSCI, green S&P) — white buys,
 * purple sells, yellow for a point with both.
 */
const BUY = '#f2f2f7';
const SELL = '#bf5af2';
const MIXED = '#ffd60a';
/** shares: Czech decimal comma, at most 4 decimals (T212 buys fractions) */
const qtyFmt = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 4 });
/** "nákup GOOG 7 ks · 293,68 US$" (the day is the heading above it) */
const tradeLabel = (t: TradeRow) =>
  `${t.side === 'buy' ? 'nákup' : 'prodej'} ${t.symbol} ${qtyFmt.format(t.quantity)} ks · ${fmoney(t.price, t.currency)}`;
const dayLabel = (iso: string) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}. ${iso.slice(0, 4)}`;

/**
 * Tooltip rows of one chart point's trades, grouped by day: a heading per day ("Obchody 12. 11. 2026 (2)",
 * no colour and no value, drawn as a section by the CSS), then that day's trades without the date.
 */
const tradeRows = (trades: TradeRow[]) => {
  const days = [...new Set(trades.map((t) => t.date))].toSorted();
  return days.flatMap((day) => {
    const list = trades.filter((t) => t.date === day);
    return [
      { label: `Obchody ${dayLabel(day)}${list.length > 1 ? ` (${list.length})` : ''}`, value: '' },
      ...list.map((x) => ({
        label: tradeLabel(x),
        value: fczk(x.amountCzk),
        color: x.side === 'buy' ? BUY : SELL,
      })),
    ];
  });
};

const ring = (color: string) => <span className="size-2 shrink-0 rounded-full border-[1.5px]" style={{ borderColor: color }} />;

/**
 * "Obchody" in the chart legend: switches the trade marks; hovering it explains the colours, in a tooltip
 * drawn like the chart's.
 */
function TradesSwitch({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <Hint
      title="Obchody v grafu"
      content={
        <>
          <div className="grid gap-1">
            {(
              [
                [BUY, 'nákup'],
                [SELL, 'prodej'],
                [MIXED, 'nákup i prodej v jednom bodě'],
              ] as const
            ).map(([c, label]) => (
              <span key={label} className="flex items-center gap-2">
                {ring(c)}
                {label}
              </span>
            ))}
          </div>
          <div className="mt-2 border-t border-separator pt-1.5 text-muted-foreground">Kliknutím {on ? 'skryješ' : 'zobrazíš'}</div>
        </>
      }
    >
      <button
        type="button"
        aria-pressed={on}
        aria-label={on ? 'Skrýt obchody v grafu' : 'Zobrazit obchody v grafu'}
        onClick={onToggle}
        className={`-mx-1 inline-flex items-center gap-1.5 rounded-full px-1 text-muted-foreground transition-opacity outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-blue ${on ? '' : 'line-through opacity-45'}`}
      >
        <span className="inline-flex gap-0.5">
          {ring(BUY)}
          {ring(SELL)}
        </span>
        Obchody
      </button>
    </Hint>
  );
}

/** the chart palette by name, for the list's dots next to the ring (same order as the chart's) */
const PALETTE = ['var(--color-blue)', 'var(--color-orange)', 'var(--color-green)', 'var(--color-purple)', 'var(--color-teal)', 'var(--color-red)'];
const chartColor = (i: number) => PALETTE[i % PALETTE.length]!;

/** what the heatmap and the donut split the portfolio by */
export const MIXES = [
  { id: 'pozice', label: 'Pozice' },
  { id: 'odvetvi', label: 'Odvětví' },
  { id: 'region', label: 'Region' },
] as const;
export type Mix = (typeof MIXES)[number]['id'];

/** The page headline, on both tabs: the portfolio's value, today's change and the value in dollars. */
export function PortfolioHero({ data, asOf, today }: { data: PortfolioData; asOf: string; today: string }) {
  const pos = useMemo(() => buildPositions(data, asOf, today), [data, asOf, today]);
  const incomeTotal = useMemo(() => cashInCzk(data, asOf).reduce((a, c) => a + c.amountCzk, 0), [data, asOf]);
  const t = useMemo(() => portfolioTotals(pos, incomeTotal), [pos, incomeTotal]);
  const usdRate = fxOn(data, 'USD', asOf);
  const closed = asOf < today;
  // the whole portfolio, big and centred like Přehled's net worth
  return (
    <Hero label={
        closed
          ? `Hodnota k 31. 12. ${asOf.slice(0, 4)}`
          : `Hodnota portfolia${data.pricesAsOf ? ` k ${when.format(new Date(data.pricesAsOf))}` : ''}`
      } value={fczk(t.value)}>
      {/* today's change (a past year: the change on its 31. 12.), then the value in dollars — like Přehled's lines */}
      <p className={`text-[13px] tabular-nums ${toneText(t.dayGain)}`}>
        {closed ? 'Změna 31. 12.' : 'Dnes'} {signed(fczk(t.dayGain), t.dayGain)}
        {Number.isFinite(usdRate) && ` · ${signed(fmoney(t.dayGain / usdRate, 'USD', 0), t.dayGain)}`} · {pct(t.dayPct)}
      </p>
      {Number.isFinite(usdRate) && (
        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{fmoney(t.value / usdRate, 'USD', 0)}</p>
      )}
    </Hero>
  );
}

/** The Přehled tab: key numbers, value vs. the market with trade marks, returns. */
export function Overview({
  data,
  asOf,
  today,
  year,
  range,
  onRange,
  mix = 'pozice',
  onMix,
}: {
  data: PortfolioData;
  /** the day shown (today, or 31. 12. of a past year) */
  asOf: string;
  today: string;
  year: number;
  range: Range;
  onRange: (r: Range) => void;
  /** what the heatmap and the donut split the portfolio by */
  mix?: Mix;
  onMix?: (m: Mix) => void;
}) {
  const pos = useMemo(() => buildPositions(data, asOf, today), [data, asOf, today]);
  const incomeTotal = useMemo(() => cashInCzk(data, asOf).reduce((a, c) => a + c.amountCzk, 0), [data, asOf]);
  const incomeYear = useMemo(() => incomeInYear(data, year), [data, year]);
  const t = useMemo(() => portfolioTotals(pos, incomeTotal), [pos, incomeTotal]);
  const ret = useMemo(() => returns(data, asOf, today), [data, asOf, today]);
  const realized = useMemo(() => realizedInYear(pos, year), [pos, year]);
  // Trading 212: tickers without a Yahoo symbol, and quantities that don't match T212's own
  const warnings = useMemo(() => {
    const t212 = data.t212;
    if (!t212?.configured) return pos.warnings;
    const unmapped = t212.instruments
      .filter((i) => !i.yahoo)
      .map((i) => `${i.name || i.ticker}: chybí symbol na Yahoo (cena podle nákupu)`);
    return [
      ...pos.warnings,
      // the sync runs by itself (every 15 min, and with Obnovit ceny); only a failure is shown
      ...(t212.error ? [`Trading 212: ${t212.error}`] : []),
      ...unmapped,
      ...(t212.positionsKnown && asOf >= today
        ? reconcile([...pos.open, ...pos.closed], t212.positions, t212.instruments)
        : []),
    ];
  }, [pos, data.t212, asOf, today]);
  // a past year shows its 31. 12.: no "today", and no current T212 cash
  const closed = asOf < today;
  const cash = data.t212?.configured && !closed ? data.t212.cash : undefined;
  // how fresh the prices are; old ones (Yahoo down) or missing ones are said out loud
  const pricesAge = data.pricesAsOf ? Date.parse(today) - Date.parse(data.pricesAsOf.slice(0, 10)) : 0;
  const pricesOld = !closed && pricesAge > 86_400_000;
  const missing = closed ? [] : (data.priceProblems ?? []);
  // cash at both brokers (now only: the exports and the T212 API know only today's balance), in Kč
  const fioCash = closed ? [] : (data.fioCash?.balances ?? []).filter((b) => b.amount !== 0);
  const cashParts = [
    ...fioCash.map((b) => ({ broker: 'Fio', ...b })),
    ...(cash ? [{ broker: 'T212', currency: cash.currency, amount: cash.available }] : []),
  ];
  const cashCzk = cashParts.reduce((a, c) => a + c.amount * fxOn(data, c.currency, asOf), 0);
  const cashKpi = cashParts.length
    ? {
        label: 'Hotovost',
        value: fczk(cashCzk),
        sub: (['Fio', 'T212'] as const)
          .map((broker) => {
            const parts = cashParts.filter((c) => c.broker === broker);
            return parts.length
              ? `${broker} ${parts.map((c) => fmoney(c.amount, c.currency, c.currency === 'CZK' ? 0 : 2)).join(' + ')}`
              : '';
          })
          .filter(Boolean)
          .join(' · '),
      }
    : null;
  // donut: the 6 biggest positions and the rest together (the chart palette has 7 colours), in tis. Kč like the other charts
  const donut = useMemo<Bar[]>(() => {
    // one slice per symbol, even when it is held at both brokers
    const bySymbol = new Map<string, number>();
    for (const p of pos.open)
      if ((p.value ?? 0) > 0) bySymbol.set(p.symbol, (bySymbol.get(p.symbol) ?? 0) + (p.value ?? 0) / 1000);
    const vals = [...bySymbol]
      .map(([label, value]) => ({ label, value }))
      .toSorted((a, b) => b.value - a.value);
    const top = vals.slice(0, 6);
    const rest = vals.slice(6).reduce((a, v) => a + v.value, 0);
    return rest > 0 ? [...top, { label: 'Ostatní', value: rest }] : top;
  }, [pos.open]);
  const firstTrade = useMemo(
    () => data.trades.reduce((m, x) => (x.date < m ? x.date : m), asOf),
    [data.trades, asOf],
  );

  const r = RANGES.find((x) => x.id === range)!;
  const start =
    range === 'ytd' ? `${asOf.slice(0, 4)}-01-01` : r.months ? monthsBefore(asOf, r.months) : firstTrade;
  const from = seriesStart(start, firstTrade);
  // daily points up to 3 years, weekly beyond
  const daily = range === 'ytd' || (r.months > 0 && r.months <= 36);
  const points = useMemo(() => valueSeries(data, from, asOf, daily ? 1 : 7), [data, from, asOf, daily]);
  // each visible line's change over the period, without the money put in or taken out meanwhile
  const flows = useMemo(() => cashFlows(data, asOf, { income: true }), [data, asOf]);
  // own money in and out (the Vloženo card): buys (incl. fees) − sales (after fees) − net dividends received
  const money = useMemo(() => {
    const trades = cashFlows(data, asOf);
    const buys = -trades.filter((f) => f.amount < 0).reduce((a, f) => a + f.amount, 0);
    const sells = trades.filter((f) => f.amount > 0).reduce((a, f) => a + f.amount, 0);
    return { buys, sells, income: incomeTotal, net: buys - sells - incomeTotal };
  }, [data, asOf, incomeTotal]);
  const changes = useMemo(
    () =>
      (
        [
          [PORTFOLIO, 'value'],
          ['MSCI World', 'msci'],
          ['S&P 500', 'sp500'],
        ] as const
      ).map(([name, key]) => ({ name, key, ...periodChange(points, flows, key) })),
    [points, flows],
  );
  // this year's change (to 31. 12. for a past year), whatever range the chart shows
  const ytd = useMemo(() => {
    const pts = valueSeries(data, seriesStart(`${asOf.slice(0, 4)}-01-01`, firstTrade), asOf, 1);
    return {
      value: periodChange(pts, flows, 'value'),
      msci: periodChange(pts, flows, 'msci'),
      sp500: periodChange(pts, flows, 'sp500'),
    };
  }, [data, asOf, firstTrade, flows]);
  const rows = useMemo<SeriesRow[]>(
    () =>
      points.flatMap((p) => [
        { x: p.date, series: PORTFOLIO, value: p.value / 1000 },
        { x: p.date, series: 'MSCI World', value: p.msci / 1000 },
        { x: p.date, series: 'S&P 500', value: p.sp500 / 1000 },
      ]),
    [points],
  );
  const [hidden, setHidden] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => INDEXES.includes(String(x))) : [];
    } catch {
      return [];
    }
  });
  const toggle = (series: string) =>
    setHidden((h) => {
      const next = h.includes(series) ? h.filter((x) => x !== series) : [...h, series];
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
      return next;
    });
  // buy / sell marks on the chart, switchable like the index lines
  const [showTrades, setShowTrades] = useState(() => localStorage.getItem(TRADES_KEY) !== '1');
  const toggleTrades = () =>
    setShowTrades((v) => {
      localStorage.setItem(TRADES_KEY, v ? '1' : '0');
      return !v;
    });
  // hidden lines leave the chart (and its axis range); colours stay tied to the full legend
  const shownRows = useMemo(() => rows.filter((row) => !hidden.includes(row.series)), [rows, hidden]);
  const events = useMemo<DateEvent[]>(() => {
    const all = [...pos.open, ...pos.closed].flatMap((p) => p.trades);
    return tradeMarks(all, points).map((m) => {
      const buys = m.trades.some((x) => x.side === 'buy');
      const sells = m.trades.some((x) => x.side === 'sell');
      return {
        x: m.x,
        value: m.value,
        color: buys && sells ? MIXED : sells ? SELL : BUY,
        rows: tradeRows(m.trades),
      };
    });
  }, [pos, points]);

  // by sector / region: a fund counts in each sector by its weights (Yahoo's profiles)
  const buckets = useMemo(
    () => (mix === 'pozice' ? [] : exposure(pos.open, data.profiles ?? {}, mix === 'odvetvi' ? 'sector' : 'region')),
    [mix, pos.open, data.profiles],
  );
  const mixTotal = buckets.reduce((a, b) => a + b.value, 0);
  const mixTiles = useMemo<HeatTile[]>(
    () =>
      buckets.map((b) => {
        const before = b.value - b.dayGain;
        return {
          key: b.label,
          label: b.label,
          value: b.value,
          dayGain: b.dayGain,
          dayPct: before ? b.dayGain / before : undefined,
          rows: [
            { label: 'Podíl', value: fpct(mixTotal ? b.value / mixTotal : Number.NaN) },
            {
              label: 'Pozice',
              value: b.symbols.length > 4 ? `${b.symbols.slice(0, 4).join(', ')} +${b.symbols.length - 4}` : b.symbols.join(', '),
            },
          ],
        };
      }),
    [buckets, mixTotal],
  );
  // the donut: the 6 biggest and the rest together (the chart palette has 7 colours), in tis. Kč
  const pieRows = useMemo<Bar[]>(() => {
    if (mix === 'pozice') return donut;
    const vals = buckets.map((b) => ({ label: b.label, value: b.value / 1000 }));
    const rest = vals.slice(6).reduce((a, v) => a + v.value, 0);
    return rest > 0 ? [...vals.slice(0, 6), { label: 'Ostatní', value: rest }] : vals;
  }, [mix, buckets, donut]);

  return (
    <div className="space-y-2.5">

      {/* this year first: the change against the market, dividends, sales, currencies */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Tile
          label={`${ytd.value.abs < 0 ? 'Nerealizovaná ztráta' : 'Nerealizovaný zisk'} YTD`}
          // the % right behind the amount, smaller, like Rozpočet's "Ušetřím / měsíc"
          value={
            <>
              {signed(fczk(ytd.value.abs), ytd.value.abs)}{' '}
              <span className="text-sm font-medium">{pct(ytd.value.pct)}</span>
            </>
          }
          sub={
            <>
              {/* how far ahead / behind each index the portfolio is this year, the index's own % in brackets */}
              <span className="block truncate">
                vs. MSCI World {pp(ytd.value.pct - ytd.msci.pct)} ({pct(ytd.msci.pct)})
              </span>
              <span className="block truncate">
                vs. S&P 500 {pp(ytd.value.pct - ytd.sp500.pct)} ({pct(ytd.sp500.pct)})
              </span>
            </>
          }
        />
        <Tile
          label="Dividendy YTD"
          value={signed(fczk(incomeYear), incomeYear)}
          sub={`celkem ${signed(fczk(incomeTotal), incomeTotal)}`}
        />
        <Tile
          label={`${realized < 0 ? 'Realizovaná ztráta' : 'Realizovaný zisk'} YTD`}
          value={signed(fczk(realized), realized)}
        />
        {/* how much of the gain the exchange rates made (incl. the broker's margin when converting) */}
        <Tile
          label="Vliv měny"
          value={signed(fczk(t.fxEffect), t.fxEffect)}
          sub={t.spread ? `z toho přirážka Fio ${signed(fczk(-t.spread), -t.spread)}` : undefined}
        />
      </div>
      {/* the prices' time sits in the headline; only a problem with them gets its own line */}
      {!closed && data.pricesAsOf && (pricesOld || missing.length > 0) && (
        <p className="-mt-1 px-1 text-[11px] text-orange">
          {pricesOld && 'Ceny jsou starší než den (Yahoo neodpovídá?), zkus Obnovit ceny'}
          {pricesOld && missing.length > 0 && ' · '}
          {missing.length > 0 && `Bez aktuální ceny: ${missing.join(', ')}`}
        </p>
      )}

      <ChartBox
        title="Hodnota · tis. Kč"
        legend={SERIES}
        toggleable={INDEXES}
        hidden={hidden}
        onToggle={toggle}
        legendExtra={<TradesSwitch on={showTrades} onToggle={toggleTrades} />}
        actions={
          <Tabs value={range} onValueChange={(v) => onRange(v as Range)}>
            <TabsList aria-label="Období grafu">
              {RANGES.map((x) => (
                <TabsTrigger key={x.id} value={x.id} className="px-2.5">
                  {x.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        }
      >
        <div
          className="mb-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] tabular-nums"
          aria-label="Změna za období"
        >
          {changes
            .filter((c) => !hidden.includes(c.name))
            .map((c) => (
              <span key={c.name} className="inline-flex items-center gap-1.5">
                <span
                  className="size-2 rounded-full"
                  style={{ background: `var(--ts-chart-${SERIES.indexOf(c.name) + 1})` }}
                />
                <span className="text-muted-foreground">{c.name}</span>
                <span className={toneText(c.abs)}>
                  {signed(fczk(c.abs), c.abs)} · {pct(c.pct)}
                </span>
              </span>
            ))}
        </div>
        <DateLines
          rows={shownRows}
          series={SERIES}
          muted={INDEXES}
          events={showTrades ? events : []}
          label="Hodnota portfolia proti trhu"
          height={320}
        />
      </ChartBox>

      <div className="grid grid-cols-2 gap-2.5">
        <Tile
          label={t.unrealized < 0 ? 'Nerealizovaná ztráta' : 'Nerealizovaný zisk'}
          value={signed(fczk(t.unrealized), t.unrealized)}
          sub={
            <>
              {/* the gain against what the held positions cost */}
              <span className="block truncate">
                {pct(t.cost ? t.unrealized / t.cost : Number.NaN)} z nákupní ceny {fczk(t.cost)}
              </span>
              {/* own money in: purchases − sales − dividends that came back; the value minus it is the total gain */}
              <span className="mt-2 block truncate">Vloženo {fczk(money.net)}</span>
              <span className="block truncate">Nákupy {fczk(money.buys)}</span>
              <span className="block truncate">Prodeje {signed(fczk(-money.sells), -money.sells)}</span>
              <span className="block truncate">Dividendy po dani {signed(fczk(-money.income), -money.income)}</span>
              <span className="block truncate">Zisk celkem {signed(fczk(t.gain), t.gain)}</span>
            </>
          }
        />
        <Tile
          label="Podle měny"
          clip={false}
          value={
            t.byCurrency.length ? (
              <span className="flex items-center justify-between gap-3">
                <span className="block min-w-0 text-[15px] leading-snug">
                  {t.byCurrency.map((c, i) => (
                    <span key={c.currency} className="flex items-center gap-1.5 truncate">
                      <span className="size-2 shrink-0 rounded-full" style={{ background: chartColor(i) }} />
                      {fmoney(c.value, c.currency, 0)}
                    </span>
                  ))}
                </span>
                {/* the shared chart donut; `.chart` gives it the palette (its colours are scoped to charts) */}
                <span
                  className="chart block w-44 shrink-0"
                  // the tooltip may be wider than this small chart (the default caps it at 80 % of it)
                  style={{ ['--ts-chart-tooltip-max-width' as string]: '16rem' }}
                >
                  <Pie
                    rows={t.byCurrency.map((c) => ({ label: c.currency, value: c.czk / 1000 }))}
                    label="Portfolio podle měny"
                    height={140}
                    donut
                    labelsOutside
                    minLabel={0.02}
                  />
                </span>
              </span>
            ) : (
              '—'
            )
          }
        />
      </div>

      <SmallKpis
        cells={[
          {
            label: 'Výnos p.a.',
            value: pct(ret.pa),
            // the indexes' yearly return on the same money and days
            sub: `MSCI World ${pct(ret.msciPa)} · S&P 500 ${pct(ret.sp500Pa)}`,
          },
          cashKpi,
        ]}
      />
      {/* the portfolio split by position, sector or region: one switch for the heatmap and the donut */}
      <Tabs value={mix} onValueChange={(v) => onMix?.(v as Mix)}>
        <TabsList aria-label="Rozložení podle">
          {MIXES.map((m) => (
            <TabsTrigger key={m.id} value={m.id} className="px-3">
              {m.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className="grid gap-2.5 lg:grid-cols-[2fr_1fr]">
        <ChartBox
          title={`${MIXES.find((m) => m.id === mix)?.label} · velikost podle hodnoty, barva podle ${closed ? 'změny 31. 12.' : 'dnešní změny'}`}
        >
          {mix === 'pozice' ? (
            <Heatmap positions={pos.open} />
          ) : (
            <HeatTiles tiles={mixTiles} label={`Portfolio podle ${mix === 'odvetvi' ? 'odvětví' : 'regionu'}`} />
          )}
        </ChartBox>
        <ChartBox title="Rozložení · tis. Kč" legend={pieRows.map((d) => d.label)}>
          <Pie rows={pieRows} label="Rozložení portfolia" height={260} donut />
        </ChartBox>
      </div>
      <Positions open={pos.open} closed={pos.closed} today={asOf} />
      {warnings.length > 0 && <p className="px-1 text-[11px] text-orange">{warnings.join(' · ')}</p>}
    </div>
  );
}
