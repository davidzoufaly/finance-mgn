import { Info } from 'lucide-react';
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import type { PortfolioData } from '../../../shared/types.ts';
import {
  type Bar,
  ChartBox,
  type DateEvent,
  DateLines,
  Pie,
  type SeriesRow,
  SLICE_COLORS,
  kczk,
} from '@/components/charts';
import { Hint } from '@/components/ui/hint';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { fczk, fmoney, fpct, fqty, signed } from '@/lib/format';
import {
  averageHold,
  incomeByPosition,
  movers,
  type Position,
  buildPositions,
  cashFlows,
  daysText,
  fxOn,
  allTimeHigh,
  type AllTimeHigh,
  cashInCzk,
  periodChange,
  seriesStart,
  expectedIncomeInYear,
  incomeInYear,
  portfolioTotals,
  realizedInYear,
  returns,
  tradeMarks,
  type TradeRow,
  type ValuePoint,
  valueSeries,
} from '@/lib/portfolio';
import { exposure } from '@/lib/profiles';
import { reconcile } from '@/lib/t212';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Hero, Tile } from '../widgets';
import { MarketStrip } from './MarketStrip';
import { type HeatTile, Heatmap, HeatTiles } from './Heatmap';
import { Positions } from './Positions';
import { BUY, MIXED, ring, SELL } from './tradeColors';

export type Range = '1m' | '3m' | '6m' | 'ytd' | '1r' | '3r' | '5r' | '10r' | 'vse';
/** chart periods, as months back from the day shown; YTD from 1. 1., Vše from the first trade (months 0) */
const RANGES: { id: Range; label: string; months: number }[] = [
  { id: '1m', label: '1M', months: 1 },
  { id: '3m', label: '3M', months: 3 },
  { id: '6m', label: '6M', months: 6 },
  { id: 'ytd', label: 'YTD', months: 0 },
  { id: '1r', label: '1R', months: 12 },
  { id: '3r', label: '3R', months: 36 },
  { id: '5r', label: '5R', months: 60 },
  { id: '10r', label: '10R', months: 120 },
  { id: 'vse', label: 'Vše', months: 0 },
];
/** the benchmarks follow the same money in and out (dividends taken out included), so the line is just the value */
const PORTFOLIO = 'Portfolio';
const SERIES = [PORTFOLIO, 'MSCI World', 'S&P 500', 'STOXX 600'];
/** the benchmark lines can be switched off in the legend; the choice is remembered in this browser */
const INDEXES = ['MSCI World', 'S&P 500', 'STOXX 600'];
const HIDDEN_KEY = 'portfolio.hiddenIndexes';
/** the main chart in % (change since the period's start) instead of tis. Kč; remembered like the hidden lines */
// v2: the default flipped to % (relative); a fresh key so an old saved "Kč" doesn't override it
const RELATIVE_KEY = 'portfolio.chartRelative.v2';
const pp1 = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 1 });
/** 16.5 → "16,5 %" (a value already in %) */
const pctPoints = (n: number) => `${pp1.format(n)} %`;
const pp1Fixed = new Intl.NumberFormat('cs-CZ', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** 16.5 → "+16,5 %", 18 → "+18,0 %" (the tooltip: one decimal always, like the legend) */
const pctPointsSigned = (n: number) => signed(`${pp1Fixed.format(n)} %`, n);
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
 * Trade marks: colours none of the lines use (blue portfolio, orange MSCI, green S&P,
 * purple STOXX) — copper buys, brown sells, yellow for a point with both.
 */
/** shares: Czech decimal comma, at most 4 decimals (T212 buys fractions) */
/** "nákup GOOG 7 ks · 293,68 US$" (the day is the heading above it) */
const tradeLabel = (t: TradeRow) =>
  `${t.side === 'buy' ? 'nákup' : 'prodej'} ${t.symbol} ${fqty(t.quantity)} ks · ${fmoney(t.price, t.currency)}`;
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
          <div className="mt-2 border-t border-separator pt-1.5 text-muted-foreground">
            Kliknutím {on ? 'skryješ' : 'zobrazíš'}
          </div>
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
const PALETTE = [
  'var(--color-blue)',
  'var(--color-orange)',
  'var(--color-green)',
  'var(--color-purple)',
  'var(--color-teal)',
  'var(--color-red)',
];
const chartColor = (i: number) => PALETTE[i % PALETTE.length]!;

/**
 * The donut's slices (biggest first): each of more than 1 % on its own, at most as many as there are colours
 * (no colour twice), the rest together as "Ostatní" (with its parts, for the tooltip).
 */
const withRest = (vals: Bar[]): Bar[] => {
  const total = vals.reduce((a, v) => a + v.value, 0);
  const own = vals.filter((v) => v.value > total * 0.01).slice(0, SLICE_COLORS);
  const rest = total - own.reduce((a, v) => a + v.value, 0);
  const parts = vals.filter((v) => !own.includes(v)).toSorted((a, b) => b.value - a.value);
  return rest > 0 ? [...own, { label: 'Ostatní', value: rest, parts }] : own;
};

/** what the heatmap and the donut split the portfolio by */
export const MIXES = [
  { id: 'pozice', label: 'Pozice' },
  { id: 'odvetvi', label: 'Odvětví' },
  { id: 'region', label: 'Region' },
] as const;
export type Mix = (typeof MIXES)[number]['id'];

/** A tile's main number with a few small lines beside it on the right (the tile stays one line tall). */
/** The open positions that gained and lost most, side by side: symbol, Kč and % of what they cost. */
/** The open positions that gained and lost most, side by side: symbol, Kč and % of what they cost. */
function Movers({ best, worst }: { best: Position[]; worst: Position[] }) {
  if (best.length === 0 && worst.length === 0) return null;
  const list = (title: string, ps: Position[], dots = false) => (
    <span className="block min-w-0">
      <span className="mb-1 block">{title}</span>
      {ps.length === 0 ? (
        <span className="block">—</span>
      ) : (
        ps.map((x, i) => (
          <span key={x.key} className="grid grid-cols-[1fr_auto] gap-x-2 py-0.5 text-[11.5px]">
            <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
              {/* the colour of its segment in the bar above */}
              {dots && <span className="size-2 shrink-0 rounded-full" style={{ background: chartColor(i) }} />}
              <span className="truncate">{x.symbol}</span>
            </span>
            <span className={`text-right ${toneText(x.gain!)}`}>{signed(fczk(x.gain!), x.gain!)}</span>
            {/* under it: % of what it cost, and the gain in the stock's own currency */}
            <span className="col-span-2 text-right text-[10px] text-muted-foreground">
              {pct(x.gainPct ?? Number.NaN)}
              {x.currency !== 'CZK' && x.gainCcy !== undefined && Number.isFinite(x.gainCcy)
                ? ` · ${signed(fmoney(x.gainCcy, x.currency), x.gainCcy)}`
                : ''}
            </span>
          </span>
        ))
      )}
    </span>
  );
  return (
    // side by side when the tile is wide enough, else one under the other (a phone)
    <span className="@container block">
      <span className="grid gap-x-5 gap-y-3 @[26rem]:grid-cols-2">
        {list('Nejvíc vydělaly', best, true)}
        {list('Nejvíc ztratily', worst)}
      </span>
    </span>
  );
}

/**
 * The whole gain as one bar, like Výdaje's category bar: a segment for each of the biggest gainers by its
 * part of the gain, the rest (all other positions, their losses taken off) in grey. Only with a gain.
 */
/** 20 000 → "20×", 2.5 → "2,5×" */
const timesFmt = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 1 });
/** what 1 Kč put in is worth now: "0,95", "1,93" */
const perKc = new Intl.NumberFormat('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const times = (n: number) => `${timesFmt.format(n >= 10 ? Math.round(n) : n)}×`;

/**
 * Under the chart: how the portfolio got from the period's start to now, split into own money put in
 * (net of sales and dividends taken out) and what the market made. start + vklady + zisk = now.
 */
function PeriodGrowth({ points, label, ret }: { points: ValuePoint[]; label: string; ret: number }) {
  const a = points[0];
  const b = points.at(-1);
  if (!a || !b || a.date === b.date) return null;
  const start = a.value;
  const end = b.value;
  const deposits = b.invested - a.invested;
  const gain = end - start - deposits;
  const put = start + deposits;
  const parts = [
    { key: 'start', name: 'Na začátku', amount: start, color: 'var(--color-muted-foreground)' },
    { key: 'in', name: deposits < 0 ? 'Výběry' : 'Vklady', amount: deposits, color: 'var(--ts-chart-1)' },
    {
      key: 'gain',
      name: gain < 0 ? 'Ztráta' : 'Zisk',
      amount: gain,
      color: gain < 0 ? 'var(--color-red)' : 'var(--color-green)',
    },
  ];
  // each part is its own piece, as wide as its amount; a withdrawal or a loss is striped
  const whole = parts.reduce((t, x) => t + Math.max(0, x.amount), 0);
  const shown = parts.filter((x) => x.amount !== 0 && !(x.key === 'start' && !(start > 0)));
  const span = shown.reduce((t, x) => t + Math.abs(x.amount), 0);
  // the gain shows its return (like the chart's legend: Modified Dietz), the other pieces their share of the bar
  const share = (n: number) => (whole > 0 ? fpct(Math.abs(n) / whole) : '');
  const pctOf = (x: (typeof parts)[number]) => (x.key === 'gain' ? pct(ret) : share(x.amount));
  const amountText = (x: (typeof parts)[number]) =>
    x.key === 'start' ? fczk(x.amount) : signed(fczk(x.amount), x.amount);
  // what fits in a piece of this width (share of the bar): all, name and %, just the %, nothing
  const fit = (w: number) => (w >= 0.3 ? 3 : w >= 0.16 ? 2 : w >= 0.06 ? 1 : 0);
  return (
    <div className="mt-2 border-t border-separator pt-2.5 text-[11px] tabular-nums">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-muted-foreground">{label}</span>
        <span>
          {start > 0 ? fczk(start) : 'nic'} → <span className="font-medium">{fczk(end)}</span>
        </span>
        {start > 0 && end / start >= 2 && <span className="text-muted-foreground">({times(end / start)})</span>}
        {/* what each Kč of own money (the start value counts as money put in) is worth now */}
        {put > 0 && end > 0 && (
          <span className="text-muted-foreground">
            · 1 Kč vložená → <span className="text-foreground">{perKc.format(end / put)} Kč</span>
          </span>
        )}
      </p>
      {span > 0 && (
        <TooltipProvider delayDuration={100}>
          <span
            className="mt-2 flex h-5 gap-0.5 overflow-hidden rounded-full bg-raised"
            role="img"
            aria-label={shown.map((x) => `${x.name} ${amountText(x)}`).join(', ')}
          >
            {shown.map((x) => {
              const level = fit(Math.abs(x.amount) / span);
              const cut = x.amount < 0;
              return (
                <Tooltip key={x.key}>
                  <TooltipTrigger asChild>
                    <span
                      className={`flex h-full min-w-1 items-center justify-center overflow-hidden px-2 text-[10.5px] font-semibold whitespace-nowrap hover:brightness-125 ${cut ? 'text-white' : 'text-black/75'}`}
                      style={{
                        flexGrow: Math.abs(x.amount),
                        flexBasis: 0,
                        background: cut
                          ? `repeating-linear-gradient(-45deg, ${x.color} 0 4px, color-mix(in oklab, ${x.color} 45%, transparent) 4px 8px)`
                          : x.color,
                      }}
                    >
                      <span className="truncate">
                        {level === 3
                          ? `${x.name} ${amountText(x)} · ${pctOf(x)}`
                          : level === 2
                            ? `${x.name} ${pctOf(x)}`
                            : level === 1
                              ? pctOf(x)
                              : ''}
                      </span>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent sideOffset={6} className="tabular-nums">
                    <span className="font-medium">{x.name}</span> · {amountText(x)} · {pctOf(x)}
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </span>
        </TooltipProvider>
      )}
    </div>
  );
}

function GainShareBar({ best, total }: { best: Position[]; total: number }) {
  if (!(total > 0) || best.length === 0) return null;
  const top = best.map((x, i) => ({ key: x.key, name: x.symbol, amount: x.gain!, color: chartColor(i) }));
  const rest = total - top.reduce((a, x) => a + x.amount, 0);
  const segs = [
    ...top,
    ...(rest > 0 ? [{ key: 'rest', name: 'Ostatní', amount: rest, color: 'var(--color-muted-foreground)' }] : []),
  ];
  // the top ones may add up to more than the whole gain (the others lost): then they share the bar
  const whole = Math.max(
    total,
    top.reduce((a, x) => a + x.amount, 0),
  );
  return (
    <span className="my-auto block py-3">
      <TooltipProvider delayDuration={100}>
        <span
          role="img"
          aria-label={`Podíl na výkonnosti: ${segs.map((x) => `${x.name} ${fpct(x.amount / total)}`).join(', ')}`}
          className="flex h-5 gap-0.5 overflow-hidden rounded-full bg-raised"
        >
          {segs.map((x) => {
            const part = x.amount / whole;
            return (
              <Tooltip key={x.key}>
                <TooltipTrigger asChild>
                  <span
                    className="flex h-full min-w-1 items-center justify-center overflow-hidden text-[10.5px] font-semibold whitespace-nowrap text-black/70 hover:brightness-125"
                    style={{ flexGrow: x.amount, flexBasis: 0, background: x.color }}
                  >
                    {/* name and % when it fits, just the % when narrower */}
                    {part >= 0.15
                      ? `${x.name} ${Math.round((x.amount / total) * 100)} %`
                      : part >= 0.07 && `${Math.round((x.amount / total) * 100)} %`}
                  </span>
                </TooltipTrigger>
                <TooltipContent sideOffset={6} className="tabular-nums">
                  <span className="font-medium">{x.name}</span> · {signed(fczk(x.amount), x.amount)} ·{' '}
                  {fpct(x.amount / total)} výkonnosti
                </TooltipContent>
              </Tooltip>
            );
          })}
        </span>
      </TooltipProvider>
    </span>
  );
}

function SideBy({ main, side }: { main: string; side: string[] }) {
  return (
    <span className="flex items-center justify-between gap-3">
      <span className="shrink-0">{main}</span>
      <span className="min-w-0 text-right text-[11px] leading-snug font-normal tracking-normal text-muted-foreground">
        {side.map((l) => (
          <span key={l} className="block truncate">
            {l}
          </span>
        ))}
      </span>
    </span>
  );
}

/** The page headline, on both tabs: the portfolio's value, today's change and the value in dollars. */

/** A label with a small info icon; hovering or focusing it opens a hint (how the number is made). */
function LabelHint({ label, title, content }: { label: string; title: string; content: ReactNode }) {
  return (
    <Hint side="right" title={title} content={content}>
      <span
        tabIndex={0}
        aria-label={`${label}: jak se počítá`}
        className="inline-flex w-fit cursor-help items-center gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-blue"
      >
        {label}
        <Info aria-hidden className="size-3 opacity-60" />
      </span>
    </Hint>
  );
}

export function PortfolioHero({ data, asOf, today }: { data: PortfolioData; asOf: string; today: string }) {
  const pos = useMemo(() => buildPositions(data, asOf, today), [data, asOf, today]);
  const incomeTotal = useMemo(() => cashInCzk(data, asOf).reduce((a, c) => a + c.amountCzk, 0), [data, asOf]);
  const t = useMemo(() => portfolioTotals(pos, incomeTotal), [pos, incomeTotal]);
  const usdRate = fxOn(data, 'USD', asOf);
  const closed = asOf < today;
  const day = Math.round(t.dayGain);
  // the whole portfolio, big and centred like Přehled's net worth
  return (
    <Hero
      label={
        closed
          ? `Hodnota k 31. 12. ${asOf.slice(0, 4)}`
          : `Hodnota portfolia${data.pricesAsOf ? ` k ${when.format(new Date(data.pricesAsOf))}` : ''}`
      }
      value={fczk(t.value)}
    >
      {/* today's change (a past year: the change on its 31. 12.), then the value in dollars — like Přehled's lines */}
      {/* in whole Kč, as shown: a change that rounds to 0 Kč is no change (white, no "+") */}
      <p className={`text-[13px] tabular-nums ${toneText(day)}`}>
        {closed ? 'Změna 31. 12.' : 'Dnes'} {signed(fczk(day), day)}
        {Number.isFinite(usdRate) && ` · ${signed(fmoney(day / usdRate, 'USD', 0), day)}`} ·{' '}
        {pct(day === 0 ? 0 : t.dayPct)}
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
  highlight,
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
  /** a symbol whose Pozice row is highlighted and scrolled to */
  highlight?: string;
}) {
  const pos = useMemo(() => buildPositions(data, asOf, today), [data, asOf, today]);
  const incomeTotal = useMemo(() => cashInCzk(data, asOf).reduce((a, c) => a + c.amountCzk, 0), [data, asOf]);
  const incomeYear = useMemo(() => incomeInYear(data, year), [data, year]);
  const incomeExpected = useMemo(() => expectedIncomeInYear(data, year, asOf), [data, year, asOf]);
  const t = useMemo(() => portfolioTotals(pos, incomeTotal), [pos, incomeTotal]);
  // the currency effect is counted from the first buy; this year's part is its change since last 31. 12.
  const fxYtd = useMemo(() => {
    const start = portfolioTotals(buildPositions(data, `${year - 1}-12-31`, today), 0);
    return t.fxEffect - start.fxEffect;
  }, [data, year, today, t.fxEffect]);
  const ret = useMemo(() => returns(data, asOf, today), [data, asOf, today]);
  const hold = useMemo(() => averageHold(pos, asOf), [pos, asOf]);
  // dividends, tax and fees per holding, for the positions' Zisk and Realizováno
  const incomeByPos = useMemo(() => incomeByPosition(data, asOf), [data, asOf]);
  // each held symbol's all-time high on the day shown, for the positions' Od ATH
  const highs = useMemo(() => {
    const m = new Map<string, AllTimeHigh>();
    for (const p of pos.open) {
      const high = allTimeHigh(data, p.symbol, asOf, p.price);
      if (high !== undefined) m.set(p.symbol, high);
    }
    return m;
  }, [pos, data, asOf]);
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
  // cash per broker, one line each: "Fio 882 Kč + 15,81 US$"
  const cashLines = (['Fio', 'T212'] as const)
    .map((broker) => {
      const parts = cashParts.filter((c) => c.broker === broker);
      return parts.length
        ? `${broker} ${parts.map((c) => fmoney(c.amount, c.currency, c.currency === 'CZK' ? 0 : 2)).join(' + ')}`
        : '';
    })
    .filter(Boolean);
  // donut: the 6 biggest positions and the rest together (the chart palette has 7 colours), in tis. Kč like the other charts
  const donut = useMemo<Bar[]>(() => {
    // one slice per symbol, even when it is held at both brokers
    const bySymbol = new Map<string, number>();
    for (const p of pos.open)
      if ((p.value ?? 0) > 0) bySymbol.set(p.symbol, (bySymbol.get(p.symbol) ?? 0) + (p.value ?? 0) / 1000);
    const vals = [...bySymbol].map(([label, value]) => ({ label, value })).toSorted((a, b) => b.value - a.value);
    return withRest(vals);
  }, [pos.open]);
  const firstTrade = useMemo(() => data.trades.reduce((m, x) => (x.date < m ? x.date : m), asOf), [data.trades, asOf]);

  const r = RANGES.find((x) => x.id === range)!;
  const start = range === 'ytd' ? `${asOf.slice(0, 4)}-01-01` : r.months ? monthsBefore(asOf, r.months) : firstTrade;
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
          ['STOXX 600', 'europe'],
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
      europe: periodChange(pts, flows, 'europe'),
    };
  }, [data, asOf, firstTrade, flows]);
  // each line's change from the period's start to every day, without the money put in or taken out
  // meanwhile (like the legend's numbers), for the tooltip
  const changeAt = useMemo(() => {
    const m = new Map<string, number>();
    const keys = [
      [PORTFOLIO, 'value'],
      ['MSCI World', 'msci'],
      ['S&P 500', 'sp500'],
      ['STOXX 600', 'europe'],
    ] as const;
    points.forEach((pt, i) => {
      if (i === 0) return;
      const upTo = points.slice(0, i + 1);
      for (const [series, key] of keys) m.set(`${pt.date}|${series}`, periodChange(upTo, flows, key).pct);
    });
    return m;
  }, [points, flows]);
  const changeNote = useCallback(
    (r: SeriesRow) => {
      const v = changeAt.get(`${r.x}|${r.series}`);
      return v === undefined || !Number.isFinite(v) ? undefined : signed(fpct(v), v);
    },
    [changeAt],
  );
  const [relative, setRelative] = useState(() => {
    try {
      return localStorage.getItem(RELATIVE_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const setRelativeSaved = (on: boolean) => {
    setRelative(on);
    try {
      localStorage.setItem(RELATIVE_KEY, on ? '1' : '0');
    } catch {
      // private mode: just not remembered
    }
  };
  // the chart's lines: tis. Kč, or (relative) the change since the period's start in %, starting at 0
  const absRows = useMemo<SeriesRow[]>(
    () =>
      points.flatMap((p) => [
        { x: p.date, series: PORTFOLIO, value: p.value / 1000 },
        { x: p.date, series: 'MSCI World', value: p.msci / 1000 },
        { x: p.date, series: 'S&P 500', value: p.sp500 / 1000 },
        { x: p.date, series: 'STOXX 600', value: p.europe / 1000 },
      ]),
    [points],
  );
  const pctOf = useCallback(
    (x: string, series: string) => (x === points[0]?.date ? 0 : (changeAt.get(`${x}|${series}`) ?? Number.NaN) * 100),
    [changeAt, points],
  );
  const rows = useMemo<SeriesRow[]>(
    () => (relative ? absRows.map((r) => ({ ...r, value: pctOf(r.x, r.series) })) : absRows),
    [relative, absRows, pctOf],
  );
  // the tooltip shows the other unit next to the one drawn
  const absAt = useMemo(() => new Map(absRows.map((r) => [`${r.x}|${r.series}`, r.value])), [absRows]);
  const absNote = useCallback(
    (r: SeriesRow) => {
      const v = absAt.get(`${r.x}|${r.series}`);
      return v === undefined || !Number.isFinite(v) ? undefined : kczk(v);
    },
    [absAt],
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
  // the split tile: by currency or by broker
  const [split, setSplit] = useState<'currency' | 'broker'>('broker');
  // currency: each in its own money; broker: in Kč (a broker holds several currencies)
  const splitRows =
    split === 'currency'
      ? t.byCurrency.map((c) => ({
          label: c.currency,
          name: undefined as string | undefined,
          czk: c.czk,
          text: fmoney(c.value, c.currency, 0),
        }))
      : t.byBroker.map((b) => {
          const label = b.broker === 'fio' ? 'Fio' : 'T212';
          // the broker's name apart from the amount, so the two read as label and value
          return { label, name: label as string | undefined, czk: b.czk, text: fczk(b.czk) };
        });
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
        // on the portfolio's line, in the unit drawn
        value: relative ? pctOf(m.x, PORTFOLIO) : m.value,
        color: buys && sells ? MIXED : sells ? SELL : BUY,
        rows: tradeRows(m.trades),
      };
    });
  }, [pos, points, relative, pctOf]);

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
              value:
                b.symbols.length > 4
                  ? `${b.symbols.slice(0, 4).join(', ')} +${b.symbols.length - 4}`
                  : b.symbols.join(', '),
            },
          ],
        };
      }),
    [buckets, mixTotal],
  );
  // the donut: the 6 biggest and the rest together (the chart palette has 7 colours), in tis. Kč
  const pieRows = useMemo<Bar[]>(() => {
    if (mix === 'pozice') return donut;
    return withRest(buckets.map((b) => ({ label: b.label, value: b.value / 1000 })));
  }, [mix, buckets, donut]);

  return (
    <div className="space-y-2.5">
      {/* this year first: the change against the market, dividends, sales, currencies */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Tile
          label={`${ytd.value.abs < 0 ? 'Nerealizovaná ztráta' : 'Nerealizovaný zisk'} YTD`}
          value={signed(fczk(ytd.value.abs), ytd.value.abs)}
          // the % under the amount; the indexes against it are in the chart
          sub={pct(ytd.value.pct)}
        />
        <Tile
          label="Dividendy YTD"
          value={signed(fczk(incomeYear), incomeYear)}
          sub={
            <>
              {/* a year still running: what came plus what last year's payments say is still to come */}
              {!closed && (
                <span className="block truncate">odhad za rok {signed(fczk(incomeExpected), incomeExpected)}</span>
              )}
              <span className="block truncate">celkem {signed(fczk(incomeTotal), incomeTotal)}</span>
            </>
          }
        />
        <Tile
          label={`${realized < 0 ? 'Realizovaná ztráta' : 'Realizovaný zisk'} YTD`}
          value={signed(fczk(realized), realized)}
          // every sale so far, like Dividendy's "celkem"
          sub={`celkem ${signed(fczk(t.realized), t.realized)}`}
        />
        {/* how much of the gain the exchange rates made (incl. the broker's margin when converting) */}
        <Tile
          label="Vliv měny YTD"
          value={signed(fczk(fxYtd), fxYtd)}
          sub={
            <>
              <span className="block truncate">celkem {signed(fczk(t.fxEffect), t.fxEffect)}</span>
              {/* how much of this year's performance (Výkonnost YTD) the exchange rates made, up or down */}
              {ytd.value.abs > 0 && (
                <span className="block truncate">{signed(fpct(fxYtd / ytd.value.abs), fxYtd)} výkonnosti YTD</span>
              )}
            </>
          }
        />
      </div>

      {/* the markets today, between this year's numbers and the chart */}
      <MarketStrip />
      {/* the prices' time sits in the headline; only a problem with them gets its own line */}
      {!closed && data.pricesAsOf && (pricesOld || missing.length > 0) && (
        <p className="-mt-1 px-1 text-[11px] text-orange">
          {pricesOld && 'Ceny jsou starší než den (Yahoo neodpovídá?), zkus Obnovit ceny'}
          {pricesOld && missing.length > 0 && ' · '}
          {missing.length > 0 && `Bez aktuální ceny: ${missing.join(', ')}`}
        </p>
      )}

      <ChartBox
        title={relative ? 'Změna za období · %' : 'Hodnota · tis. Kč'}
        legend={SERIES}
        toggleable={INDEXES}
        hidden={hidden}
        onToggle={toggle}
        legendExtra={<TradesSwitch on={showTrades} onToggle={toggleTrades} />}
        actions={
          <span className="flex flex-wrap items-center gap-2">
            {/* the whole chart in tis. Kč, or in % since the period's start */}
            <Tabs value={relative ? 'pct' : 'czk'} onValueChange={(v) => setRelativeSaved(v === 'pct')}>
              <TabsList aria-label="Jednotka grafu">
                <TabsTrigger value="czk" className="px-2.5">
                  Kč
                </TabsTrigger>
                <TabsTrigger value="pct" className="px-2.5">
                  %
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <Tabs value={range} onValueChange={(v) => onRange(v as Range)}>
              <TabsList aria-label="Období grafu">
                {RANGES.map((x) => (
                  <TabsTrigger key={x.id} value={x.id} className="px-2.5">
                    {x.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </span>
        }
      >
        <div className="mb-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] tabular-nums" aria-label="Změna za období">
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
          label={relative ? 'Změna portfolia proti trhu v %' : 'Hodnota portfolia proti trhu'}
          height={320}
          format={relative ? pctPoints : undefined}
          tipFormat={relative ? pctPointsSigned : undefined}
          tipNote={relative ? absNote : changeNote}
        />
        <PeriodGrowth
          points={points}
          ret={changes[0]?.pct ?? Number.NaN}
          label={range === 'vse' ? 'Od prvního nákupu' : `Od ${dayLabel(points[0]?.date ?? asOf)}`}
        />
      </ChartBox>

      {/* the lower tiles in one row: gain, the split, then return and cash stacked */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        <Tile
          label={
            <LabelHint
              label="Výkonnost"
              title="Výkonnost = zisk z pozic, které držíš"
              content={
                <span className="block max-w-64 whitespace-normal text-muted-foreground">
                  Dnešní hodnota otevřených pozic minus to, co stály.
                </span>
              }
            />
          }
          fill="sub"
          value={signed(fczk(t.unrealized), t.unrealized)}
          sub={
            <>
              {/* the gain against what the held positions cost */}
              <span className="block truncate">
                {pct(t.cost ? t.unrealized / t.cost : Number.NaN)} z nákupní ceny {fczk(t.cost)}
              </span>
              <GainShareBar best={movers(pos.open).best} total={t.unrealized} />
              <Movers {...movers(pos.open)} />
              <span className="mb-2.5 block" />
              {/* the totals side by side, label over value (on a phone: label · value rows); how "Vloženo" adds up sits in its hint */}
              <span className="@container block border-t border-separator pt-2.5 text-[11.5px]">
                <span className="grid gap-x-5 gap-y-1 @[26rem]:grid-cols-3">
                  <span className="flex justify-between gap-2 @[26rem]:flex-col @[26rem]:gap-0">
                    <LabelHint
                      label="Zisk celkem"
                      title="Zisk celkem = vše, co portfolio vydělalo"
                      content={
                        <span className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 tabular-nums">
                          <span className="text-muted-foreground">Výkonnost (držené pozice)</span>
                          <span className="text-right">{signed(fczk(t.unrealized), t.unrealized)}</span>
                          <span className="text-muted-foreground">Realizováno (prodeje)</span>
                          <span className="text-right">{signed(fczk(t.realized), t.realized)}</span>
                          <span className="text-muted-foreground">Dividendy po dani</span>
                          <span className="text-right">{signed(fczk(t.income), t.income)}</span>
                          <span className="text-muted-foreground">Poplatky</span>
                          <span className="text-right">{signed(fczk(-t.fees), -t.fees)}</span>
                        </span>
                      }
                    />
                    <span className="text-foreground">{signed(fczk(t.gain), t.gain)}</span>
                  </span>
                  {/* how much of the whole gain the exchange rates made, up or down */}
                  <span className="flex justify-between gap-2 @[26rem]:flex-col @[26rem]:gap-0">
                    <span>Vliv měny</span>
                    <span className="text-foreground">
                      {signed(fczk(t.fxEffect), t.fxEffect)}
                      {t.gain > 0 && (
                        <span className="ml-1 text-[10px] text-muted-foreground">
                          {signed(fpct(t.fxEffect / t.gain), t.fxEffect)}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="flex justify-between gap-2 @[26rem]:flex-col @[26rem]:gap-0">
                    <Hint
                      side="right"
                      title="Vloženo = vlastní peníze v portfoliu"
                      content={
                        <span className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 tabular-nums">
                          <span className="text-muted-foreground">Nákupy</span>
                          <span className="text-right">{fczk(money.buys)}</span>
                          <span className="text-muted-foreground">Prodeje</span>
                          <span className="text-right">{signed(fczk(-money.sells), -money.sells)}</span>
                          <span className="text-muted-foreground">Dividendy po dani</span>
                          <span className="text-right">{signed(fczk(-money.income), -money.income)}</span>
                        </span>
                      }
                    >
                      {/* the label, then a small info icon that opens how the sum adds up */}
                      <span
                        tabIndex={0}
                        aria-label="Vloženo: jak se počítá"
                        className="inline-flex w-fit cursor-help items-center gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-blue"
                      >
                        Vloženo
                        <Info aria-hidden className="size-3 opacity-60" />
                      </span>
                    </Hint>
                    <span className="text-foreground">{fczk(money.net)}</span>
                  </span>
                </span>
              </span>
            </>
          }
        />
        <Tile
          label={
            // a title like the other tiles', the switch on the right
            <span className="flex items-center justify-between gap-2">
              <span>Diverzifikace</span>
              <Tabs value={split} onValueChange={(v) => setSplit(v as 'currency' | 'broker')}>
                <TabsList aria-label="Rozdělit podle" className="h-7! p-0.5">
                  {/* the default (broker) first */}
                  <TabsTrigger value="broker" className="px-2 text-xs">
                    Podle brokera
                  </TabsTrigger>
                  <TabsTrigger value="currency" className="px-2 text-xs">
                    Podle měny
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </span>
          }
          clip={false}
          fill="value"
          value={
            splitRows.length ? (
              <span className="flex items-center justify-between gap-3">
                <span className="block min-w-0 space-y-2 text-[17px] leading-snug">
                  {splitRows.map((r, i) => (
                    <span key={r.label} className="flex items-center gap-1.5 truncate">
                      <span className="size-2 shrink-0 rounded-full" style={{ background: chartColor(i) }} />
                      {r.name && <span className="w-10 shrink-0 text-[13px] text-muted-foreground">{r.name}</span>}
                      {r.text}
                    </span>
                  ))}
                </span>
                {/* the shared chart donut; `.chart` gives it the palette (its colours are scoped to charts) */}
                <span
                  className="chart block w-44 shrink-0 sm:w-60"
                  // the tooltip may be wider than this small chart (the default caps it at 80 % of it)
                  style={{ ['--ts-chart-tooltip-max-width' as string]: '16rem' }}
                >
                  <Pie
                    rows={splitRows.map((r) => ({ label: r.label, value: r.czk / 1000 }))}
                    label={split === 'currency' ? 'Portfolio podle měny' : 'Portfolio podle brokera'}
                    height={210}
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
        <div className="grid auto-rows-fr gap-2.5 sm:col-span-2 lg:col-span-1">
          {/* the small comparisons sit beside the main number, to keep these two tiles low */}
          <Tile
            label="Výnos p.a."
            clip={false}
            value={
              <SideBy
                main={pct(ret.pa)}
                // the indexes' yearly return on the same money and days; in brackets the index against the portfolio (− = the index did worse)
                side={[
                  `MSCI World ${pct(ret.msciPa)} (${pp(ret.msciPa - ret.pa)})`,
                  `S&P 500 ${pct(ret.sp500Pa)} (${pp(ret.sp500Pa - ret.pa)})`,
                  `STOXX 600 ${pct(ret.europePa)} (${pp(ret.europePa - ret.pa)})`,
                ]}
              />
            }
          />
          {/* closed positions: first buy to last sale; open ones: first buy to the day shown */}
          {(hold.closed !== undefined || hold.open !== undefined) && (
            <Tile
              label="Průměrná doba držení"
              clip={false}
              value={
                <SideBy
                  main={hold.closed !== undefined ? daysText(hold.closed) : '—'}
                  side={[
                    `uzavřené pozice (${pos.closed.length})`,
                    hold.open !== undefined ? `otevřené ${daysText(hold.open)}` : 'žádné otevřené',
                  ]}
                />
              }
            />
          )}
          {cashParts.length > 0 && (
            <Tile label="Hotovost" clip={false} value={<SideBy main={fczk(cashCzk)} side={cashLines} />} />
          )}
        </div>
      </div>

      {/* the portfolio split by position, sector or region: one framed section, its switch drives both charts */}
      <section aria-labelledby="mix-title" className="rounded-[22px] bg-card p-2.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-0.5 pl-2">
          <h2 id="mix-title" className="text-[15px] font-semibold">
            Rozložení
          </h2>
          <Tabs value={mix} onValueChange={(v) => onMix?.(v as Mix)}>
            <TabsList aria-label="Rozložení podle">
              {MIXES.map((m) => (
                <TabsTrigger key={m.id} value={m.id} className="px-3">
                  {m.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
        <div className="grid gap-2.5 lg:grid-cols-[2fr_auto_1fr]">
          <ChartBox title={`Velikost podle hodnoty, barva podle ${closed ? 'změny 31. 12.' : 'dnešní změny'}`}>
            {mix === 'pozice' ? (
              <Heatmap positions={pos.open} />
            ) : (
              <HeatTiles tiles={mixTiles} label={`Portfolio podle ${mix === 'odvetvi' ? 'odvětví' : 'regionu'}`} />
            )}
          </ChartBox>
          {/* a thin line between the two charts, side by side only */}
          <div aria-hidden className="my-4 hidden w-px bg-separator lg:block" />
          <ChartBox title="Podíl · tis. Kč" legend={pieRows.map((d) => d.label)} legendCycle>
            <Pie rows={pieRows} label="Rozložení portfolia" height={340} donut smallOutside />
          </ChartBox>
        </div>
      </section>
      <Positions
        open={pos.open}
        closed={pos.closed}
        today={asOf}
        income={incomeByPos}
        highs={highs}
        highlight={highlight}
      />
      {warnings.length > 0 && <p className="px-1 text-[11px] text-orange">{warnings.join(' · ')}</p>}
    </div>
  );
}
