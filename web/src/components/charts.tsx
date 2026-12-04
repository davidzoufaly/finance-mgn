import { barX, barY, defineChart, dot, group, lineY, ruleY, text } from '@tanstack/charts';
import { crosshair } from '@tanstack/charts/crosshair';
import { pie, polar, radialArc, radialText } from '@tanstack/charts/polar';
import { Chart } from '@tanstack/charts/react';
import { scaleBand } from '@tanstack/charts/scales/band';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { scalePoint } from '@tanstack/charts/scales/point';
import { tooltip } from '@tanstack/charts/tooltip';
import { type ReactNode, useMemo } from 'react';
import { MONTHS, MONTHS_SHORT } from '../lib/calc';
import { fk, fk0, fpct } from '../lib/format';

export interface SeriesRow {
  x: string;
  series: string;
  value: number;
}

export interface Bar {
  label: string;
  value: number;
}

/** Chart on a Wallet card, with an optional title and legend. */
export function ChartBox({
  title,
  legend,
  actions,
  children,
}: {
  title?: string;
  legend?: string[];
  /** controls on the right of the title row (e.g. a period switch) */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    // fills its grid cell; the chart sits vertically centred under the title/legend row
    <div className="chart flex h-full min-w-0 flex-col rounded-[18px] bg-card p-4">
      {(title || legend || actions) && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          {title && <span className="font-medium text-muted-foreground">{title}</span>}
          {legend?.map((s, i) => (
            <span key={s} className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full" style={{ background: `var(--ts-chart-${i + 1})` }} />
              {s}
            </span>
          ))}
          {actions && <span className="ml-auto">{actions}</span>}
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col justify-center">{children}</div>
    </div>
  );
}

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
  row: (d: Record<string, unknown>, p: TipPoint) => { label: string; value: string },
) => ({
  use: tooltip,
  content: (points: readonly TipPoint[], ctx: { primaryPoint?: unknown }) => {
    const first = (ctx.primaryPoint ?? points[0]) as TipPoint | undefined;
    return {
      title: first ? fullMonth(title(first.datum as Record<string, unknown>)) : '',
      rows: points.map((p) => ({ ...row(p.datum as Record<string, unknown>, p), color: p.color })),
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
const tipAllSeries = (all: readonly SeriesRow[], series: readonly string[], value: (r: SeriesRow) => string) => ({
  use: tooltip,
  // beside the column, so it never covers the highlighted dots
  placement: ['right', 'left'] as const,
  offset: 14,
  content: (points: readonly TipPoint[], ctx: { primaryPoint?: unknown }) => {
    const hovered = ((ctx.primaryPoint ?? points[0]) as TipPoint | undefined)?.datum as SeriesRow | undefined;
    if (!hovered) return { rows: [] };
    const here = all.filter((r) => r.x === hovered.x && Number.isFinite(r.value));
    return {
      title: fullMonth(hovered.x),
      rows: series.flatMap((name, i) => {
        const r = here.find((h) => h.series === name);
        return r ? [{ label: name, value: value(r), color: `var(--ts-chart-${i + 1})` }] : [];
      }),
    };
  },
});

/** Horizontal bars, one series (sheet: "Výdaje Q1..Q4"). */
export function HBars({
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
      marks: [barX(data, { x: 'value', y: 'label', key: 'label', fill: 'var(--ts-chart-1)', radius: 4 })],
      scales: {
        y: { scale: () => scaleBand().padding(0.25) },
        x: { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { format } } },
      },
      tooltip: tip(
        (d) => String(d.label),
        (d) => ({ label: label, value: tipFormat(num(d.value)) }),
      ),
    });
  }, [rows, format, tipFormat, label]);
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
}: {
  rows: readonly SeriesRow[];
  series: string[];
  label: string;
  height?: number;
  stacked?: boolean;
}) {
  const definition = useMemo(
    () =>
      defineChart({
        marks: [
          barY(rows, {
            x: 'x',
            y: 'value',
            color: 'series',
            key: (d) => `${d.x}|${d.series}`,
            ...(stacked ? {} : { layout: group({ padding: 0.1 }), radius: 3 }),
          }),
          columnBand(),
        ],
        ...COLUMN_FOCUS,
        color: { domain: series },
        scales: {
          // stacked columns stay slim; grouped ones keep their room for side-by-side bars
          x: { scale: () => scaleBand().padding(stacked ? 0.85 : 0.25) },
          y: { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { format: (v) => fk0(v) } } },
        },
        tooltip: tipAllSeries(rows, series, (r) => kczk(r.value)),
      }),
    [rows, series, stacked],
  );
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
const LABEL = { x: 'x', y: 'value', z: 'series', color: 'series', dy: -9, fontSize: 10, fontWeight: 500, anchor: 'middle' } as const;

/**
 * Lines over ordered categories. `ratio` adds one more line on its own % axis on the right
 * (the sheet's "Poměr ušetřeno" on the secondary axis). Non-finite values are gaps, like #N/A.
 */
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
}: {
  rows: readonly SeriesRow[];
  series: string[];
  label: string;
  height?: number;
  format?: Fmt;
  ratio?: { series: string; rows: readonly SeriesRow[] };
  /** print each point's value next to it */
  labels?: boolean;
  tipFormat?: Fmt;
  /** horizontal reference lines (e.g. every million), labelled at the left end */
  refLines?: readonly { value: number; label: string }[];
  /** highlighted points with a label (e.g. where a million was first crossed) */
  markers?: readonly { x: string; value: number; label: string }[];
}) {
  const definition = useMemo(() => {
    const gaps = (rs: readonly SeriesRow[]) => rs.map((r) => ({ ...r, value: Number.isFinite(r.value) ? r.value : null }));
    const opts = { x: 'x', y: 'value', z: 'series', color: 'series', points: true } as const;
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
    return defineChart({
      marks: [
        lineY(gaps(rows), { ...opts, key: (d) => `${d.x}|${d.series}` }),
        ...(ratio ? [lineY(gaps(ratio.rows), { ...opts, key: (d) => `${d.x}|${d.series}`, yScale: 'ratio' })] : []),
        ...(refLines?.length
          ? [
              ruleY(refLines, { y: 'value', stroke: GOLD, strokeOpacity: 0.45, strokeWidth: 1, strokeDasharray: '4 4' }),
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
              dot(markers, { x: 'x', y: 'value', key: (d) => `mk|${d.label}`, r: 5, fill: GOLD, stroke: '#1c1c1e', strokeWidth: 2 }),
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
              text(
                rows.filter((r) => Number.isFinite(r.value)),
                {
                  ...LABEL,
                  key: (d) => `t|${d.x}|${d.series}`,
                  text: (d) => format(d.value),
                  dy: (d) => dyOf.get(`${d.x}|${d.series}`) ?? ABOVE,
                },
              ),
              ...(ratio
                ? [
                    text(
                      ratio.rows.filter((r) => Number.isFinite(r.value)),
                      { ...LABEL, key: (d) => `t|${d.x}|${d.series}`, text: (d) => pctTick(d.value), yScale: 'ratio', dy: BELOW },
                    ),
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
      ),
    });
  }, [rows, series, format, ratio, labels, tipFormat, refLines, markers]);
  return <Chart definition={definition} height={height} ariaLabel={label} />;
}

/** Pie of positive parts (sheet: asset types). */
export function Pie({ rows, label, height = 180 }: { rows: Bar[]; label: string; height?: number }) {
  const definition = useMemo(() => {
    const data = rows.filter((r) => r.value > 0);
    const slices = pie(data, { value: 'value' });
    return defineChart({
      marks: [
        polar({
          inset: 4,
          radiusRatio: 0.9,
          marks: [
            radialArc(slices, { innerRadius: 0, color: 'label', key: 'label' }),
            // share in % inside each slice big enough to hold it
            radialText(
              slices.filter((d) => d.fraction >= 0.05),
              {
                angle: 'angle',
                radius: () => 0.62,
                text: (d) => `${Math.round(d.fraction * 100)} %`,
                key: (d) => `pct|${d.label}`,
                fill: '#fff',
                fontSize: 11,
                fontWeight: 600,
                anchor: 'middle',
                baseline: 'middle',
              },
            ),
          ],
          // pie slices carry their angles in radians; labels sit at 62 % of the radius
          scales: {
            angle: { scale: scaleLinear().domain([0, 2 * Math.PI]) },
            radius: { scale: scaleLinear().domain([0, 1]) },
          },
        }),
      ],
      scales: { x: null, y: null },
      color: { domain: data.map((r) => r.label) },
      tooltip: tip(
        (d) => String(d.label),
        (d) => {
          const total = data.reduce((a, r) => a + r.value, 0);
          return { label: 'hodnota', value: `${kczk(num(d.value))} · ${fpct(total ? num(d.value) / total : Number.NaN)}` };
        },
      ),
    });
  }, [rows]);
  return <Chart definition={definition} height={height} ariaLabel={label} />;
}
