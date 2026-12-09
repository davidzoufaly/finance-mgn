import { barX, barY, defineChart, dot, group, lineY, ruleY, text } from '@tanstack/charts';
import { crosshair } from '@tanstack/charts/crosshair';
import { pie, polar, radialArc, radialRule, radialText } from '@tanstack/charts/polar';
import { Chart } from '@tanstack/charts/react';
import { scaleBand } from '@tanstack/charts/scales/band';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { scalePoint } from '@tanstack/charts/scales/point';
import { tooltip } from '@tanstack/charts/tooltip';
import { type ReactNode, useMemo } from 'react';
import { MONTHS, MONTHS_SHORT } from '../lib/calc';
import { fdate, fk, fk0, fpct } from '../lib/format';
import { Hint } from './ui/hint';

export interface SeriesRow {
  x: string;
  series: string;
  value: number;
}

export interface Bar {
  label: string;
  value: number;
  /** what a grouped slice ("Ostatní") is made of: the pie's tooltip lists them */
  parts?: Bar[];
}

/** Chart on a Wallet card, with an optional title and legend. */
export function ChartBox({
  title,
  legend,
  actions,
  toggleable,
  hidden,
  onToggle,
  legendExtra,
  legendCycle,
  children,
}: {
  title?: string;
  legend?: string[];
  /** controls on the right of the title row (e.g. a period switch) */
  actions?: ReactNode;
  /** legend items that can be switched off: clicking one calls `onToggle` (others stay plain labels) */
  toggleable?: string[];
  /** legend items switched off (drawn faded, struck through) */
  hidden?: string[];
  onToggle?: (series: string) => void;
  /** more legend items after the series (e.g. a switch for trade marks) */
  legendExtra?: ReactNode;
  /** legend colours as a Pie draws its slices (`sliceColor`), for more than 7 of them */
  legendCycle?: boolean;
  children: ReactNode;
}) {
  return (
    // fills its grid cell; the chart sits vertically centred under the title/legend row
    <div className="chart flex h-full min-w-0 flex-col rounded-[18px] bg-card p-4">
      {(title || legend || actions || legendExtra) && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
          {title && <span className="font-medium text-muted-foreground">{title}</span>}
          {legend?.map((s, i) => {
            const color = legendCycle ? sliceColor(i, s) : `var(--ts-chart-${i + 1})`;
            const swatch = <span className="size-2 rounded-full" style={{ background: color }} />;
            if (!toggleable?.includes(s) || !onToggle)
              return (
                <span key={s} className="inline-flex items-center gap-1.5 text-muted-foreground">
                  {swatch}
                  {s}
                </span>
              );
            const off = hidden?.includes(s) ?? false;
            return (
              <Hint
                key={s}
                title={s}
                content={<span className="text-muted-foreground">Kliknutím {off ? 'zobrazíš' : 'skryješ'}</span>}
              >
                <button
                  type="button"
                  aria-pressed={!off}
                  aria-label={off ? `Zobrazit ${s}` : `Skrýt ${s}`}
                  onClick={() => onToggle(s)}
                  className={`-mx-1 inline-flex items-center gap-1.5 rounded-full px-1 text-muted-foreground transition-opacity outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-blue ${off ? 'line-through opacity-45' : ''}`}
                >
                  {swatch}
                  {s}
                </button>
              </Hint>
            );
          })}
          {legendExtra}
          {actions && <span className="ml-auto">{actions}</span>}
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col justify-center">{children}</div>
    </div>
  );
}

/** how many distinct slice colours there are (the 6 first, then 12 more; 7 is the rest's grey) */
export const SLICE_COLORS = 18;
/** a slice's colour by its place: the palette in order, never repeated; "Ostatní" grey */
export const sliceColor = (i: number, label?: string) =>
  label === 'Ostatní' || i >= SLICE_COLORS ? 'var(--ts-chart-7)' : `var(--ts-chart-${i < 6 ? i + 1 : i + 2})`;

const finite = (v: number) => (Number.isFinite(v) ? v : 0);
type Fmt = (v: number) => string;

/** Chart values are thousands of CZK: tooltips say so in words, e.g. "93,4 tis. Kč". */
export const kczk: Fmt = (v) => `${fk(v)} tis. Kč`;

interface TipPoint {
  datum: unknown;
  yValue: unknown;
  color: string;
  groupLabel: string;
}
/**
 * Human-readable tooltip: a title (the month, quarter or bar name) and one row per series,
 * instead of the library's raw "x / y" pairs.
 */
const tip = (
  title: (d: Record<string, unknown>) => string,
  row: (d: Record<string, unknown>, p: TipPoint) => { label: string; value: string; color?: string },
) => ({
  use: tooltip,
  content: (points: readonly TipPoint[], ctx: { primaryPoint?: unknown }) => {
    const first = (ctx.primaryPoint ?? points[0]) as TipPoint | undefined;
    return {
      title: first ? fullMonth(title(first.datum as Record<string, unknown>)) : '',
      rows: points.map((p) => {
        const r = row(p.datum as Record<string, unknown>, p);
        return { ...r, color: r.color ?? p.color };
      }),
    };
  },
});
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v));
/** Axis says "Led", the tooltip says "Leden". */
const fullMonth = (x: string) => {
  const i = (MONTHS_SHORT as readonly string[]).indexOf(x);
  return i >= 0 ? (MONTHS[i] ?? x) : x;
};

/**
 * Tooltip listing every series at the hovered x (month / quarter), like a table row:
 * "Led · Výdaje 93,4 tis. Kč · Příjmy 140,9 tis. Kč …". Colours follow the chart's series order.
 */
const tipAllSeries = (
  all: readonly SeriesRow[],
  series: readonly string[],
  value: (r: SeriesRow) => string,
  /** extra rows under the series, from the hovered column's rows */
  extra?: (here: readonly SeriesRow[]) => { label: string; value: string; color?: string }[],
  /** the tooltip title from the hovered x (default: month names spelled out) */
  title: (x: string) => string = fullMonth,
) => ({
  use: tooltip,
  // beside the column, so it never covers the highlighted dots
  placement: ['right', 'left'] as const,
  offset: 14,
  content: (points: readonly TipPoint[], ctx: { primaryPoint?: unknown }) => {
    const hovered = ((ctx.primaryPoint ?? points[0]) as TipPoint | undefined)?.datum as SeriesRow | undefined;
    if (!hovered) return { rows: [] };
    const here = all.filter((r) => r.x === hovered.x && Number.isFinite(r.value));
    return {
      title: title(hovered.x),
      rows: [
        ...series.flatMap((name, i) => {
          const r = here.find((h) => h.series === name);
          return r ? [{ label: name, value: value(r), color: `var(--ts-chart-${i + 1})` }] : [];
        }),
        ...(extra?.(here) ?? []),
      ],
    };
  },
});

/** A tooltip row `of[0]` − `of[1]` of the hovered column (e.g. "Rozdíl"), signed. */
export interface TipDiff {
  label: string;
  of: [string, string];
}
const diffRows = (diff: TipDiff | undefined, fmt: Fmt) =>
  diff
    ? (here: readonly SeriesRow[]) => {
        const [a, b] = diff.of.map((name) => here.find((h) => h.series === name)?.value);
        if (a === undefined || b === undefined) return [];
        return [{ label: diff.label, value: `${a - b > 0 ? '+' : ''}${fmt(a - b)}` }];
      }
    : undefined;

/** Horizontal bars, one series (sheet: "Výdaje Q1..Q4"). */
export function HBars({
  rows,
  label,
  height = 150,
  format = fk0,
  tipFormat = kczk,
  values,
}: {
  rows: Bar[];
  label: string;
  height?: number;
  format?: Fmt;
  tipFormat?: Fmt;
  /** print each value at the end of its bar */
  values?: boolean;
}) {
  const definition = useMemo(() => {
    const data = rows.map((r) => ({ ...r, value: finite(r.value) }));
    // room on the right (and left, for negatives) so the end labels are not cut off
    const lo = Math.min(0, ...data.map((d) => d.value));
    const hi = Math.max(0, ...data.map((d) => d.value));
    const pad = (hi - lo || 1) * 0.18;
    return defineChart({
      marks: [
        barX(data, { x: 'value', y: 'label', key: 'label', fill: 'var(--ts-chart-1)', radius: 4 }),
        ...(values
          ? [
              // no label where there is no value yet (e.g. a quarter still to come)
              text(
                rows.filter((r) => Number.isFinite(r.value)),
                {
                  x: 'value',
                  y: 'label',
                  key: (d) => `v|${d.label}`,
                  text: (d) => format(d.value),
                  fill: 'var(--ts-chart-1)',
                  fontSize: 10,
                  fontWeight: 600,
                  anchor: (d) => (d.value < 0 ? 'end' : 'start'),
                  dx: (d) => (d.value < 0 ? -6 : 6),
                },
              ),
            ]
          : []),
      ],
      scales: {
        y: { scale: () => scaleBand().padding(0.25) },
        x: values
          ? {
              scale: scaleLinear().domain([lo < 0 ? lo - pad : 0, hi + pad]),
              nice: true,
              grid: true,
              axis: { ticks: { format } },
            }
          : { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { format } } },
      },
      // just the bar's own name and value ("Investice Q1  23,1 tis. Kč"), no chart title
      // no ring drawn around the hovered bar (the tooltip says which one it is)
      focusRing: false,
      tooltip: {
        use: tooltip,
        content: (points: readonly TipPoint[], ctx: { primaryPoint?: unknown }) => {
          const p = (ctx.primaryPoint ?? points[0]) as TipPoint | undefined;
          const d = p?.datum as Record<string, unknown> | undefined;
          return { rows: d ? [{ label: String(d.label), value: tipFormat(num(d.value)), color: p!.color }] : [] };
        },
      },
    });
  }, [rows, format, tipFormat, values]);
  return <Chart definition={definition} height={height} ariaLabel={label} />;
}

/** Vertical bars, one series (sheet: "plán / plán YTD / YTD"). */
export function VBars({
  rows,
  label,
  height = 150,
  format = fk0,
  tipFormat = kczk,
}: {
  rows: Bar[];
  label: string;
  height?: number;
  format?: Fmt;
  tipFormat?: Fmt;
}) {
  const definition = useMemo(() => {
    const data = rows.map((r) => ({ ...r, value: finite(r.value) }));
    return defineChart({
      marks: [barY(data, { x: 'label', y: 'value', key: 'label', fill: 'var(--ts-chart-1)', radius: 4 })],
      scales: {
        x: { scale: () => scaleBand().padding(0.3) },
        y: { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { format } } },
      },
      // no ring drawn around the hovered bar (the tooltip says which one it is)
      focusRing: false,
      tooltip: tip(
        (d) => String(d.label),
        (d) => ({ label: label, value: tipFormat(num(d.value)) }),
      ),
    });
  }, [rows, format, tipFormat, label]);
  return <Chart definition={definition} height={height} ariaLabel={label} />;
}

/** Grouped (or stacked) vertical bars by series. Values in k. */
export function GroupedBars({
  rows,
  series,
  label,
  height = 150,
  stacked,
  totals,
  values,
  diff,
}: {
  rows: readonly SeriesRow[];
  series: string[];
  label: string;
  height?: number;
  stacked?: boolean;
  /** print the column total on top of each stacked column */
  totals?: boolean;
  /** print each bar's value on top of it (grouped bars) */
  values?: boolean;
  /** one more tooltip row: `of[0]` − `of[1]` of the hovered column */
  diff?: TipDiff;
}) {
  const definition = useMemo(() => {
    // Text can't follow the group layout, so labels sit on a hidden linear x scale ("xv") laid out
    // with the same d3 band maths as the bars: outer band padding P per x, inner padding p per series.
    const xs = [...new Set(rows.map((r) => r.x))];
    const P = 0.25;
    const p = 0.1;
    const k = series.length;
    const barCenter = (r: SeriesRow) =>
      P + xs.indexOf(r.x) + ((1 - P) / (k + p)) * (p + series.indexOf(r.series) + (1 - p) / 2);
    const sums = new Map<string, number>();
    for (const r of rows) if (Number.isFinite(r.value)) sums.set(r.x, (sums.get(r.x) ?? 0) + r.value);
    const totalRows = [...sums].map(([x, value]) => ({ x, value }));
    return defineChart({
      marks: [
        barY(rows, {
          x: 'x',
          y: 'value',
          color: 'series',
          key: (d) => `${d.x}|${d.series}`,
          ...(stacked ? {} : { layout: group({ padding: 0.1 }), radius: 3 }),
        }),
        ...(stacked && totals
          ? [
              text(totalRows, {
                x: 'x',
                y: 'value',
                key: (d) => `sum|${d.x}`,
                text: (d) => fk0(d.value),
                fill: '#ebebf5',
                fontSize: 10,
                fontWeight: 600,
                anchor: 'middle',
                dy: -9,
              }),
            ]
          : []),
        ...(!stacked && values
          ? [
              text(
                rows.filter((r) => Number.isFinite(r.value)),
                {
                  ...LABEL,
                  x: barCenter,
                  xScale: 'xv',
                  key: (d) => `v|${d.x}|${d.series}`,
                  text: (d) => fk0(d.value),
                },
              ),
            ]
          : []),
        columnBand(),
      ],
      ...COLUMN_FOCUS,
      color: { domain: series },
      scales: {
        // stacked columns stay slim; grouped ones keep their room for side-by-side bars
        x: { scale: () => scaleBand().padding(stacked ? 0.7 : P) },
        y: { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { format: (v) => fk0(v) } } },
        ...(!stacked && values
          ? { xv: { channel: 'x', scale: scaleLinear().domain([0, xs.length + P]), axis: false } }
          : {}),
      },
      tooltip: tipAllSeries(rows, series, (r) => kczk(r.value), diffRows(diff, kczk)),
    });
  }, [rows, series, stacked, totals, values, diff]);
  return <Chart definition={definition} height={height} ariaLabel={label} />;
}

const pctTick = (v: number) => `${Math.round(v * 100)} %`;
/** milestone colour (Apple yellow) */
const GOLD = '#ffd60a';

/**
 * Hovering anywhere over a month/quarter selects the whole column: a guide (line or band) cuts
 * through every series and all their points light up, matching the all-series tooltip.
 */
const COLUMN_FOCUS = { focus: 'nearest-x', maxFocusDistance: Number.POSITIVE_INFINITY, focusRing: false } as const;
const columnRule = () => crosshair({ x: { stroke: '#8e8e93', strokeOpacity: 0.55, strokeWidth: 1 }, y: false });
/** Invisible dots that grow on every series at the hovered month (the line's own dots can't resize). */
const columnDots = (data: readonly SeriesRow[], yScale?: string) =>
  dot(
    data.filter((r) => Number.isFinite(r.value)),
    {
      x: 'x',
      y: 'value',
      color: 'series',
      key: (d) => `dot|${d.x}|${d.series}`,
      r: 0,
      ...(yScale ? { yScale } : {}),
      states: [
        {
          when: { focus: 'x' },
          style: { r: 5, stroke: '#1c1c1e', strokeWidth: 2 },
          transition: { type: 'tween', duration: 140, easing: 'ease-out' },
        },
      ],
    },
  );
const columnBand = () => crosshair({ x: { band: { fill: '#ffffff', fillOpacity: 0.06, radius: 6 } }, y: false });
/** small value label just above a point, in the series' colour */
const LABEL = {
  x: 'x',
  y: 'value',
  z: 'series',
  color: 'series',
  dy: -9,
  fontSize: 10,
  fontWeight: 500,
  anchor: 'middle',
} as const;

/**
 * Lines over ordered categories. `ratio` adds one more line on its own % axis on the right
 * (the sheet's "Poměr ušetřeno" on the secondary axis). Non-finite values are gaps, like #N/A.
 */
/** a stable empty default (a fresh [] would rebuild the chart on every render) */
const NO_SERIES: string[] = [];

export function Lines({
  rows,
  series,
  label,
  height = 220,
  format = fk0,
  ratio,
  labels = false,
  tipFormat = kczk,
  refLines,
  markers,
  diff,
  muted = NO_SERIES,
  points = true,
}: {
  rows: readonly SeriesRow[];
  series: string[];
  label: string;
  height?: number;
  format?: Fmt;
  ratio?: { series: string; rows: readonly SeriesRow[] };
  /** series drawn fainter and thinner (secondary lines next to the main one) */
  muted?: string[];
  /** a dot on every point; off: dots only on the hovered column */
  points?: boolean;
  /** print each point's value next to it; 'last' only at the latest x where every series has a value */
  labels?: boolean | 'last';
  tipFormat?: Fmt;
  /** horizontal reference lines (e.g. every million), labelled at the left end */
  refLines?: readonly { value: number; label: string }[];
  /** highlighted points with a label (e.g. where a million was first crossed) */
  markers?: readonly { x: string; value: number; label: string }[];
  /** one more tooltip row: `of[0]` − `of[1]` of the hovered month */
  diff?: TipDiff;
}) {
  const definition = useMemo(() => {
    const gaps = (rs: readonly SeriesRow[]) =>
      rs.map((r) => ({ ...r, value: Number.isFinite(r.value) ? r.value : null }));
    const opts = { x: 'x', y: 'value', z: 'series', color: 'series', points } as const;
    const ratioValues = (ratio?.rows ?? []).map((r) => r.value).filter(Number.isFinite);
    const values = rows.map((r) => r.value).filter(Number.isFinite);
    // spread labels of one x apart: highest above its point, lowest below, the middle one toward the bigger gap
    const ABOVE = -9;
    const BELOW = 15;
    const dyOf = new Map<string, number>();
    for (const x of new Set(rows.map((r) => r.x))) {
      const here = rows.filter((r) => r.x === x && Number.isFinite(r.value)).toSorted((a, b) => b.value - a.value);
      here.forEach((r, i) => {
        const top = here[0]!.value;
        const bottom = here.at(-1)!.value;
        const dy = i === 0 ? ABOVE : i === here.length - 1 ? BELOW : top - r.value > r.value - bottom ? ABOVE : BELOW;
        dyOf.set(`${r.x}|${r.series}`, dy);
      });
    }
    const xs = [...new Set(rows.map((r) => r.x))];
    const lastX = xs.findLast((x) => rows.filter((r) => r.x === x).every((r) => Number.isFinite(r.value)));
    const labelled = (rs: readonly SeriesRow[]) =>
      rs.filter((r) => Number.isFinite(r.value) && (labels !== 'last' || r.x === lastX));
    return defineChart({
      marks: [
        // the main lines, then the muted ones fainter and thinner so the main one leads
        ...[false, true].map((faint) =>
          lineY(gaps(rows.filter((r) => muted.includes(r.series) === faint)), {
            ...opts,
            key: (d) => `${faint ? 'm' : 'l'}|${d.x}|${d.series}`,
            ...(faint ? { strokeOpacity: 0.45, strokeWidth: 1.25 } : {}),
          }),
        ),
        ...(ratio ? [lineY(gaps(ratio.rows), { ...opts, key: (d) => `${d.x}|${d.series}`, yScale: 'ratio' })] : []),
        ...(refLines?.length
          ? [
              ruleY(refLines, {
                y: 'value',
                stroke: GOLD,
                strokeOpacity: 0.45,
                strokeWidth: 1,
                strokeDasharray: '4 4',
              }),
              // labels on the left end, where the lines are still low and don't cover them
              text(refLines, {
                x: () => rows[0]?.x ?? '',
                y: 'value',
                text: 'label',
                key: (d) => `ref|${d.value}`,
                fill: GOLD,
                fontSize: 10,
                fontWeight: 600,
                anchor: 'start',
                dx: -4,
                dy: -5,
              }),
            ]
          : []),
        ...(markers?.length
          ? [
              dot(markers, {
                x: 'x',
                y: 'value',
                key: (d) => `mk|${d.label}`,
                r: 5,
                fill: GOLD,
                stroke: '#1c1c1e',
                strokeWidth: 2,
              }),
              text(markers, {
                x: 'x',
                y: 'value',
                text: 'label',
                key: (d) => `mkt|${d.label}`,
                fill: GOLD,
                fontSize: 10,
                fontWeight: 600,
                anchor: 'end',
                dx: -8,
                dy: -8,
              }),
            ]
          : []),
        columnRule(),
        columnDots(rows),
        ...(ratio ? [columnDots(ratio.rows, 'ratio')] : []),
        ...(labels
          ? [
              text(labelled(rows), {
                ...LABEL,
                key: (d) => `t|${d.x}|${d.series}`,
                text: (d) => format(d.value),
                dy: (d) => dyOf.get(`${d.x}|${d.series}`) ?? ABOVE,
              }),
              ...(ratio
                ? [
                    text(labelled(ratio.rows), {
                      ...LABEL,
                      key: (d) => `t|${d.x}|${d.series}`,
                      text: (d) => pctTick(d.value),
                      yScale: 'ratio',
                      dy: BELOW,
                    }),
                  ]
                : []),
            ]
          : []),
      ],
      color: { domain: ratio ? [...series, ratio.series] : series },
      scales: {
        x: { scale: () => scalePoint().padding(0.3) },
        // money axis from 0 (or below for losses), so a few close values don't look like big swings
        y: {
          scale: scaleLinear().domain([Math.min(0, ...values), Math.max(1, ...values)]),
          nice: true,
          grid: true,
          axis: { ticks: { format } },
        },
        // the % axis starts at 0 (or below for losses), so the ratio line sits apart from the money lines
        ...(ratio
          ? {
              ratio: {
                channel: 'y',
                side: 'right',
                scale: scaleLinear().domain([Math.min(0, ...ratioValues), Math.max(0.01, ...ratioValues)]),
                nice: true,
                axis: { ticks: { format: pctTick } },
              },
            }
          : {}),
      },
      ...COLUMN_FOCUS,
      tooltip: tipAllSeries(
        ratio ? [...rows, ...ratio.rows] : rows,
        ratio ? [...series, ratio.series] : series,
        (r) => (ratio && r.series === ratio.series ? fpct(r.value) : tipFormat(r.value)),
        diffRows(diff, tipFormat),
      ),
    });
  }, [rows, series, format, ratio, labels, tipFormat, refLines, markers, diff, muted, points]);
  return <Chart definition={definition} height={height} ariaLabel={label} />;
}

export interface DateEvent {
  /** YYYY-MM-DD of the chart point it sits on */
  x: string;
  /** y position, same unit as the rows (tis. Kč) */
  value: number;
  color: string;
  /** tooltip rows shown when its point is hovered */
  rows: { label: string; value: string; color?: string }[];
}

/**
 * Lines over many dates (YYYY-MM-DD x). Unlike `Lines`, the axis names only year starts (or month
 * starts for short ranges), points get a dot only when hovered, and `events` (e.g. trades) sit on the
 * line as coloured dots whose details join the hovered day's tooltip.
 */
export function DateLines({
  rows,
  series,
  label,
  height = 300,
  events = [],
  muted = [],
  format = fk0,
  tipFormat = kczk,
  tipNote,
}: {
  rows: readonly SeriesRow[];
  series: string[];
  label: string;
  height?: number;
  events?: readonly DateEvent[];
  /** more text after a series' value in the tooltip (e.g. its change since the period's start) */
  tipNote?: (r: SeriesRow) => string | undefined;
  format?: Fmt;
  tipFormat?: Fmt;
  /** series drawn fainter and thinner (e.g. benchmarks next to the portfolio) */
  muted?: string[];
}) {
  const definition = useMemo(() => {
    const xs = [...new Set(rows.map((r) => r.x))];
    const years = new Set(xs.map((x) => x.slice(0, 4))).size;
    // the first point of each year (long ranges) or month (up to two years)
    const byYear = years > 2;
    const starts = xs.filter((x, i) => i > 0 && x.slice(0, byYear ? 4 : 7) !== xs[i - 1]!.slice(0, byYear ? 4 : 7));
    // the first point is labelled only when no year/month starts in the range (it would crowd the next label)
    const ticks = starts.length ? starts : xs.slice(0, 1);
    const tickLabel = (x: unknown) => {
      const d = String(x);
      return byYear ? d.slice(0, 4) : `${MONTHS_SHORT[Number(d.slice(5, 7)) - 1]?.toLowerCase()} ${d.slice(2, 4)}`;
    };
    const values = rows.map((r) => r.value).filter(Number.isFinite);
    const evAt = new Map<string, DateEvent[]>();
    for (const e of events) evAt.set(e.x, [...(evAt.get(e.x) ?? []), e]);
    const colours = [...new Set(events.map((e) => e.color))];
    return defineChart({
      marks: [
        // the main lines, then the muted ones (e.g. benchmarks) fainter and thinner so the main one leads
        ...[false, true].map((faint) =>
          lineY(
            rows
              .filter((r) => muted.includes(r.series) === faint)
              .map((r) => ({ ...r, value: Number.isFinite(r.value) ? r.value : null })),
            {
              x: 'x',
              y: 'value',
              z: 'series',
              color: 'series',
              key: (d) => `${faint ? 'm' : 'l'}|${d.x}|${d.series}`,
              ...(faint ? { strokeOpacity: 0.45, strokeWidth: 1.25 } : {}),
            },
          ),
        ),
        ...colours.map((c) =>
          dot(
            events.filter((e) => e.color === c),
            // rings: the event's colour as the outline, the card's colour inside (the line doesn't show through)
            { x: 'x', y: 'value', key: (d) => `ev|${d.x}|${c}`, r: 3, fill: '#1c1c1e', stroke: c, strokeWidth: 1.5 },
          ),
        ),
        columnRule(),
        columnDots(rows),
      ],
      color: { domain: series },
      scales: {
        x: { scale: () => scalePoint().padding(0.02), axis: { ticks: { values: ticks, format: tickLabel } } },
        y: {
          scale: scaleLinear().domain([Math.min(0, ...values), Math.max(1, ...values)]),
          nice: true,
          grid: true,
          axis: { ticks: { format } },
        },
      },
      ...COLUMN_FOCUS,
      tooltip: tipAllSeries(
        rows,
        series,
        (r) => {
          const note = tipNote?.(r);
          return note ? `${tipFormat(r.value)} · ${note}` : tipFormat(r.value);
        },
        // the events' own rows (they may start with heading rows: no colour, no value, drawn as a section)
        (here) => (here[0] ? (evAt.get(here[0].x) ?? []).flatMap((e) => e.rows) : []),
        (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x) ? fdate(x) : x),
      ),
    });
  }, [rows, series, events, format, tipFormat, muted, tipNote]);
  return <Chart definition={definition} height={height} ariaLabel={label} />;
}

/** where a small slice's outside label sits (ring = 1): just outside, or further out next to a close neighbour */
const NEAR = 1.2;
const FAR = 1.45;
/** how many of a grouped slice's parts its tooltip lists by name */
const TIP_PARTS = 15;
/** Pie of positive parts (sheet: asset types). */
export function Pie({
  rows,
  label,
  height = 180,
  donut = false,
  labelsOutside = false,
  minLabel = 0.05,
  smallOutside = false,
  tipFormat = kczk,
}: {
  rows: Bar[];
  label: string;
  height?: number;
  /** a ring instead of a full pie */
  donut?: boolean;
  /** write each slice's % just outside it (small charts, e.g. in a card) instead of on the slice */
  labelsOutside?: boolean;
  /** slices below this share get no % label (or one outside the ring, with `smallOutside`) */
  minLabel?: number;
  /** big slices keep their % on the slice, the small ones get it just outside the ring */
  smallOutside?: boolean;
  /** the hover tooltip's value format (default: tis. Kč) */
  tipFormat?: Fmt;
}) {
  const definition = useMemo(() => {
    const data = rows.filter((r) => r.value > 0);
    const slices = pie(data, { value: 'value' });
    const small = smallOutside && !labelsOutside ? slices.filter((d) => d.fraction < minLabel) : [];
    // a small slice's label sits just outside the ring, or further out when the one before is close and near
    const far = new Set<string>();
    small.forEach((d, i) => {
      const prev = small[i - 1];
      if (prev && !far.has(prev.label) && Math.abs(num(d.angle) - num(prev.angle)) < 0.3) far.add(d.label);
    });
    // the palette, in order; a rest slice ("Ostatní") is always grey (matches ChartBox's legend dots)
    const colors = data.map((r, i) => sliceColor(i, r.label));
    return defineChart({
      marks: [
        polar({
          // outside labels need room around the ring
          // room for the outside labels inside the chart (the focus outline goes round it, not through a label)
          inset: labelsOutside ? 24 : smallOutside && small.length ? 46 : 4,
          radiusRatio: 0.9,
          marks: [
            radialArc(slices, { innerRadius: (l) => (donut ? l.radius * 0.55 : 0), color: 'label', key: 'label' }),
            // share in % on each slice big enough to hold it, or just outside it
            radialText(
              slices.filter((d) => d.fraction >= minLabel),
              {
                angle: 'angle',
                radius: () => (labelsOutside ? 1.3 : donut ? 0.78 : 0.62),
                text: (d) => `${Math.round(d.fraction * 100)} %`,
                key: (d) => `pct|${d.label}`,
                fill: labelsOutside ? 'var(--color-foreground)' : '#fff',
                fontSize: 11,
                fontWeight: 600,
                anchor: 'middle',
                baseline: 'middle',
              },
            ),
            // a thin line from the ring to each outside label
            radialRule(small, {
              angle: 'angle',
              radius1: 1.03,
              radius2: (d) => (far.has(d.label) ? FAR : NEAR) - 0.08,
              key: (d) => `line|${d.label}`,
              stroke: 'var(--color-muted-foreground)',
              strokeOpacity: 0.6,
              strokeWidth: 1,
            }),
            // the small slices' % outside the ring; close neighbours alternate near and far so they do not overlap
            radialText(small, {
              angle: 'angle',
              radius: (d) => (far.has(d.label) ? FAR : NEAR),
              text: (d) => `${Math.round(d.fraction * 100)} %`,
              key: (d) => `out|${d.label}`,
              fill: 'var(--color-muted-foreground)',
              fontSize: 10,
              fontWeight: 600,
              anchor: 'middle',
              baseline: 'middle',
            }),
          ],
          // pie slices carry their angles in radians; labels sit at 62 % of the radius
          scales: {
            angle: { scale: scaleLinear().domain([0, 2 * Math.PI]) },
            radius: { scale: scaleLinear().domain([0, 1]) },
          },
        }),
      ],
      scales: { x: null, y: null },
      // no ring drawn around the hovered slice (the tooltip says which one it is)
      focusRing: false,
      color: { domain: data.map((r) => r.label), range: colors },
      tooltip: {
        use: tooltip,
        content: (points: readonly TipPoint[], ctx: { primaryPoint?: unknown }) => {
          const first = (ctx.primaryPoint ?? points[0]) as TipPoint | undefined;
          const d = (first?.datum ?? {}) as Record<string, unknown>;
          const total = data.reduce((a, r) => a + r.value, 0);
          const share = (v: number) => fpct(total ? v / total : Number.NaN);
          // the slice's colour (the hovered point may be its % label, drawn in the text colour)
          const i = data.findIndex((r) => r.label === d.label);
          const row = {
            label: 'hodnota',
            value: `${tipFormat(num(d.value))} · ${share(num(d.value))}`,
            color: i < 0 ? first?.color : colors[i],
          };
          // a grouped slice lists what is in it, biggest first; a long list ends with how many more
          const parts = (i < 0 ? undefined : data[i]!.parts) ?? [];
          const shown = parts.slice(0, TIP_PARTS);
          const more = parts.slice(TIP_PARTS);
          const moreValue = more.reduce((a, r) => a + r.value, 0);
          return {
            title: first ? String(d.label) : '',
            rows: [
              row,
              // a heading row (no colour, no value) draws a line between the whole slice and its parts
              ...(parts.length ? [{ label: 'Z toho', value: '' }] : []),
              ...shown.map((r) => ({ label: r.label, value: `${tipFormat(r.value)} · ${share(r.value)}` })),
              ...(more.length
                ? [{ label: `+${more.length} dalších`, value: `${tipFormat(moreValue)} · ${share(moreValue)}` }]
                : []),
            ],
          };
        },
      },
    });
  }, [rows, donut, labelsOutside, minLabel, smallOutside, tipFormat]);
  return <Chart definition={definition} height={height} ariaLabel={label} />;
}
