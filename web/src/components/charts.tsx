import { barX, barY, defineChart, group, lineY, text } from '@tanstack/charts';
import { pie, polar, radialArc } from '@tanstack/charts/polar';
import { Chart } from '@tanstack/charts/react';
import { scaleBand } from '@tanstack/charts/scales/band';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { scalePoint } from '@tanstack/charts/scales/point';
import { tooltip } from '@tanstack/charts/tooltip';
import { type ReactNode, useMemo } from 'react';
import { fk0 } from '../lib/format';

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
export function ChartBox({ title, legend, children }: { title?: string; legend?: string[]; children: ReactNode }) {
  return (
    <div className="chart min-w-0 rounded-[18px] bg-card p-4">
      {(title || legend) && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          {title && <span className="font-medium text-muted-foreground">{title}</span>}
          {legend?.map((s, i) => (
            <span key={s} className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full" style={{ background: `var(--ts-chart-${i + 1})` }} />
              {s}
            </span>
          ))}
        </div>
      )}
      {children}
    </div>
  );
}

const finite = (v: number) => (Number.isFinite(v) ? v : 0);
type Fmt = (v: number) => string;

/** Horizontal bars, one series (sheet: "Výdaje Q1..Q4"). */
export function HBars({ rows, label, height = 150, format = fk0 }: { rows: Bar[]; label: string; height?: number; format?: Fmt }) {
  const definition = useMemo(() => {
    const data = rows.map((r) => ({ ...r, value: finite(r.value) }));
    return defineChart({
      marks: [barX(data, { x: 'value', y: 'label', key: 'label', fill: 'var(--ts-chart-1)', radius: 4 })],
      scales: {
        y: { scale: () => scaleBand().padding(0.25) },
        x: { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { format } } },
      },
      tooltip,
    });
  }, [rows, format]);
  return <Chart definition={definition} height={height} ariaLabel={label} />;
}

/** Vertical bars, one series (sheet: "plán / plán YTD / YTD"). */
export function VBars({ rows, label, height = 150, format = fk0 }: { rows: Bar[]; label: string; height?: number; format?: Fmt }) {
  const definition = useMemo(() => {
    const data = rows.map((r) => ({ ...r, value: finite(r.value) }));
    return defineChart({
      marks: [barY(data, { x: 'label', y: 'value', key: 'label', fill: 'var(--ts-chart-1)', radius: 4 })],
      scales: {
        x: { scale: () => scaleBand().padding(0.3) },
        y: { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { format } } },
      },
      tooltip,
    });
  }, [rows, format]);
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
        ],
        color: { domain: series },
        scales: {
          x: { scale: () => scaleBand().padding(0.25) },
          y: { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { format: (v) => fk0(v) } } },
        },
        tooltip,
      }),
    [rows, series, stacked],
  );
  return <Chart definition={definition} height={height} ariaLabel={label} />;
}

const pctTick = (v: number) => `${Math.round(v * 100)} %`;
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
}: {
  rows: readonly SeriesRow[];
  series: string[];
  label: string;
  height?: number;
  format?: Fmt;
  ratio?: { series: string; rows: readonly SeriesRow[] };
  /** print each point's value next to it */
  labels?: boolean;
}) {
  const definition = useMemo(() => {
    const gaps = (rs: readonly SeriesRow[]) => rs.map((r) => ({ ...r, value: Number.isFinite(r.value) ? r.value : null }));
    const opts = { x: 'x', y: 'value', z: 'series', color: 'series', points: true } as const;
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
        y: { scale: scaleLinear, nice: true, grid: true, axis: { ticks: { format } } },
        ...(ratio ? { ratio: { channel: 'y', side: 'right', scale: scaleLinear, nice: true, axis: { ticks: { format: pctTick } } } } : {}),
      },
      tooltip,
    });
  }, [rows, series, format, ratio, labels]);
  return <Chart definition={definition} height={height} ariaLabel={label} />;
}

/** Pie of positive parts (sheet: asset types). */
export function Pie({ rows, label, height = 180 }: { rows: Bar[]; label: string; height?: number }) {
  const definition = useMemo(() => {
    const data = rows.filter((r) => r.value > 0);
    return defineChart({
      marks: [
        polar({
          inset: 4,
          radiusRatio: 0.9,
          marks: [radialArc(pie(data, { value: 'value' }), { innerRadius: 0, color: 'label', key: 'label' })],
          scales: { angle: null, radius: null },
        }),
      ],
      scales: { x: null, y: null },
      color: { domain: data.map((r) => r.label) },
      tooltip,
    });
  }, [rows]);
  return <Chart definition={definition} height={height} ariaLabel={label} />;
}
