import { areaY, barY, defineChart, dot, lineY, ruleY, text } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scalePoint } from "@tanstack/charts/scales/point";
import { tooltip } from "@tanstack/charts/tooltip";
import { useMemo } from "react";
import type { AnalysisBlock } from "../../../shared/analysis";
import { MONTHS_SHORT } from "@/lib/calc";
import { fdate, fmoney } from "@/lib/format";
import { useNarrow } from "@/lib/useNarrow";

type Of<T extends AnalysisBlock["type"]> = Extract<AnalysisBlock, { type: T }>;

const n2 = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 2 });
/** "2,78 mld. $", "9,6 %" */
const withUnit = (v: number, unit: string) => `${n2.format(v)}${unit === "%" ? " %" : ` ${unit}`}`;

/** The chart's data in words, for a screen reader (the figure's caption). */
export function chartSummary(b: Of<"bars"> | Of<"line"> | Of<"price">, currency: string): string {
  if (b.type === "price") {
    const first = b.points[0];
    const last = b.points.at(-1);
    const bands = b.bands.map((x) => `${x.kind === "support" ? "podpora" : "odpor"} ${x.label}`).join(", ");
    return `${b.title}: od ${first ? `${fmoney(first.close, currency)} (${fdate(first.date)})` : "—"} do ${
      last ? `${fmoney(last.close, currency)} (${fdate(last.date)})` : "—"
    }. ${bands}.${b.ma200 === undefined ? "" : ` 200denní průměr ${fmoney(b.ma200, currency)}.`}`;
  }
  return `${b.title}: ${b.points
    .map((p) => `${p.label} ${withUnit(p.value, b.unit)}${"forecast" in p && p.forecast ? " (výhled)" : ""}`)
    .join(", ")}.`;
}

interface TipPoint {
  datum: unknown;
  color: string;
}
/** One-point tooltip: a title and rows from the hovered datum. */
const tipOf = <D,>(
  title: (d: D) => string,
  rows: (d: D, color: string) => { label: string; value: string; color?: string }[],
) => ({
  use: tooltip,
  content: (points: readonly TipPoint[], ctx: { primaryPoint?: unknown }) => {
    const p = (ctx.primaryPoint ?? points[0]) as TipPoint | undefined;
    if (!p) return { rows: [] };
    const d = p.datum as D;
    return { title: title(d), rows: rows(d, p.color) };
  },
});

/** Bars by label. A forecast bar is faint with a dashed outline and says "výhled" next to its value. */
export function BarsChart({ block }: { block: Of<"bars"> }) {
  const narrow = useNarrow();
  const definition = useMemo(() => {
    const data = block.points.map((p) => ({ ...p, forecast: p.forecast ?? false }));
    // on a phone only the last actual and the forecast keep their labels
    const lastActual = data.filter((d) => !d.forecast).at(-1)?.label;
    const labelled = narrow ? data.filter((d) => d.forecast || d.label === lastActual) : data;
    return defineChart({
      marks: [
        barY(data, {
          x: "label",
          y: "value",
          key: "label",
          fill: (d) =>
            d.forecast ? "color-mix(in srgb, var(--color-blue) 22%, var(--card))" : "var(--ts-chart-1)",
          stroke: (d) => (d.forecast ? "var(--color-blue)" : "none"),
          strokeDasharray: (d) => (d.forecast ? "4 3" : "none"),
          radius: 4,
        }),
        text(labelled, {
          x: "label",
          y: "value",
          key: (d) => `v|${d.label}`,
          text: (d) => (d.forecast ? `výhled ${n2.format(d.value)}` : n2.format(d.value)),
          fill: (d) => (d.forecast ? "var(--color-blue)" : "var(--muted-foreground)"),
          fontSize: 11,
          dy: -8,
        }),
      ],
      scales: {
        x: { scale: () => scaleBand().padding(0.3) },
        y: {
          scale: scaleLinear,
          nice: true,
          grid: true,
          axis: { ticks: { format: (v: number) => n2.format(v) } },
        },
      },
      // no ring drawn around the hovered bar (the tooltip says which one it is)
      focusRing: false,
      tooltip: tipOf<(typeof data)[number]>(
        (d) => (d.forecast ? `${d.label} · výhled firmy, ne výsledek` : d.label),
        (d) => [{ label: block.title, value: withUnit(d.value, block.unit) }],
      ),
    });
  }, [block, narrow]);
  return <Chart definition={definition} height={narrow ? 170 : 190} ariaLabel={block.title} />;
}

export function LineChart({ block }: { block: Of<"line"> }) {
  const narrow = useNarrow();
  const definition = useMemo(() => {
    const last = block.points.at(-1)?.label;
    const labelled = narrow ? block.points.filter((p) => p.label === last) : block.points;
    return defineChart({
      marks: [
        lineY(block.points, {
          x: "label",
          y: "value",
          key: "label",
          stroke: "var(--ts-chart-2)",
          strokeWidth: 2,
        }),
        dot(block.points, {
          x: "label",
          y: "value",
          key: (d) => `d|${d.label}`,
          r: 3,
          fill: "var(--ts-chart-2)",
          // the hovered point grows, with a ring of the card's colour (like the portfolio charts)
          states: [
            {
              when: { focus: "x" },
              style: { r: 5.5, stroke: "#1c1c1e", strokeWidth: 2 },
              transition: { type: "tween", duration: 140, easing: "ease-out" },
            },
          ],
        }),
        text(labelled, {
          x: "label",
          y: "value",
          key: (d) => `t|${d.label}`,
          text: (d) => withUnit(d.value, block.unit),
          fill: "var(--muted-foreground)",
          fontSize: 11,
          dy: -10,
        }),
      ],
      scales: {
        x: { scale: () => scalePoint().padding(0.3) },
        y: {
          scale: scaleLinear,
          nice: true,
          grid: true,
          axis: { ticks: { format: (v: number) => n2.format(v) } },
        },
      },
      // the hovered point is its own dot: no ring drawn around it as well
      focusRing: false,
      tooltip: tipOf<(typeof block.points)[number]>(
        (d) => d.label,
        (d, color) => [{ label: block.title, value: withUnit(d.value, block.unit), color }],
      ),
    });
  }, [block, narrow]);
  return <Chart definition={definition} height={narrow ? 170 : 190} ariaLabel={block.title} />;
}

/**
 * The price line over support and resistance bands and the 200-day average. The bands are told apart by
 * more than colour: resistance has an outline, support is a plain fill; their names and ranges are listed
 * under the plot, so the axis side stays clear.
 */
export function PriceChart({ block, currency }: { block: Of<"price">; currency: string }) {
  const narrow = useNarrow();
  const definition = useMemo(() => {
    const pts = block.points;
    const xs = pts.map((p) => p.date);
    const last = pts.at(-1);
    const bandRows = block.bands.flatMap((b, i) =>
      xs.map((date) => ({ date, band: i, from: b.from, to: b.to })),
    );
    const values = [
      ...pts.map((p) => p.close),
      ...block.bands.flatMap((b) => [b.from, b.to]),
      ...(block.ma200 === undefined ? [] : [block.ma200]),
    ];
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const pad = (hi - lo || 1) * 0.06;
    // a tick at each month start (or year start over 3 years), thinned to fit
    const byYear = new Set(xs.map((x) => x.slice(0, 4))).size > 3;
    const ticks = xs.filter(
      (x, i) => i > 0 && x.slice(0, byYear ? 4 : 7) !== xs[i - 1]!.slice(0, byYear ? 4 : 7),
    );
    const most = narrow ? 4 : 8;
    const thin = ticks.filter((_, i) => i % Math.max(1, Math.ceil(ticks.length / most)) === 0);
    const tickLabel = (x: unknown) => {
      const d = String(x);
      return byYear
        ? d.slice(0, 4)
        : `${MONTHS_SHORT[Number(d.slice(5, 7)) - 1]?.toLowerCase()} ${d.slice(2, 4)}`;
    };
    return defineChart({
      marks: [
        ...block.bands.map((b, i) =>
          areaY(
            bandRows.filter((r) => r.band === i),
            b.kind === "support"
              ? {
                  x: "date",
                  y1: "from",
                  y2: "to",
                  key: (d) => `b|${i}|${d.date}`,
                  fill: "var(--color-green)",
                  fillOpacity: 0.2,
                }
              : {
                  x: "date",
                  y1: "from",
                  y2: "to",
                  key: (d) => `b|${i}|${d.date}`,
                  fill: "var(--color-red)",
                  fillOpacity: 0.1,
                  stroke: "var(--color-red)",
                  strokeWidth: 1,
                },
          ),
        ),
        ...(block.ma200 === undefined
          ? []
          : [
              ruleY([block.ma200], {
                stroke: "var(--muted-foreground)",
                strokeDasharray: "4 4",
                strokeWidth: 1,
              }),
            ]),
        lineY(pts, { x: "date", y: "close", key: "date", stroke: "var(--ts-chart-1)", strokeWidth: 2 }),
        ...(last
          ? [dot([last], { x: "date", y: "close", key: () => "last", r: 4, fill: "var(--ts-chart-1)" })]
          : []),
      ],
      scales: {
        x: { scale: () => scalePoint().padding(0.02), axis: { ticks: { values: thin, format: tickLabel } } },
        y: {
          scale: scaleLinear().domain([lo - pad, hi + pad]),
          grid: true,
          axis: { ticks: { format: (v: number) => fmoney(v, currency, 0) } },
        },
      },
      tooltip: tipOf<Record<string, unknown>>(
        (d) => (typeof d.date === "string" ? fdate(d.date) : ""),
        (d, color) =>
          typeof d.close === "number"
            ? [{ label: "Cena", value: fmoney(d.close, currency), color }]
            : typeof d.from === "number" && typeof d.to === "number"
              ? [
                  {
                    label: "Zóna",
                    value: `${fmoney(d.from, currency)} – ${fmoney(d.to as number, currency)}`,
                  },
                ]
              : [],
      ),
    });
  }, [block, currency, narrow]);
  const sorted = block.bands.toSorted((a, b) => b.to - a.to);
  return (
    <div>
      <Chart definition={definition} height={narrow ? 220 : 300} ariaLabel={block.title} />
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
        {sorted.map((b) => (
          <li key={b.label + b.kind} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden
              className={
                b.kind === "support"
                  ? "inline-block h-2.5 w-4 rounded-sm bg-green/40"
                  : "inline-block h-2.5 w-4 rounded-sm border border-red bg-red/15"
              }
            />
            <span className="text-muted-foreground">{b.kind === "support" ? "podpora" : "odpor"}</span>
            <span className="tabular-nums">{b.label}</span>
          </li>
        ))}
        {block.ma200 !== undefined && (
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden className="inline-block w-4 border-t border-dashed border-muted-foreground" />
            <span className="text-muted-foreground">200denní průměr</span>
            <span className="tabular-nums">{fmoney(block.ma200, currency)}</span>
          </li>
        )}
      </ul>
    </div>
  );
}
