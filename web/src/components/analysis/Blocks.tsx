import { type ReactNode, useState } from 'react';
import type { AnalysisBlock, AnalysisTone } from '../../../shared/analysis';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { dividendOf, scenario, zoneOf } from '@/lib/analysis';
import { fmoney, fpct } from '@/lib/format';
import { parseNumber } from '@/lib/txEdit';
import { cn } from '@/lib/utils';
import { ChartBox } from '../charts';
import { Panel } from '../widgets';
import { BarsChart, chartSummary, LineChart, PriceChart } from './AnalysisCharts';
import { inline, Md } from './Md';

type Of<T extends AnalysisBlock['type']> = Extract<AnalysisBlock, { type: T }>;

const toneText: Record<AnalysisTone, string> = {
  good: 'text-green',
  bad: 'text-red',
  warn: 'text-orange',
  neutral: 'text-foreground',
};
const toneBox: Record<AnalysisTone, string> = {
  good: 'bg-green/12',
  bad: 'bg-red/12',
  warn: 'bg-orange/12',
  neutral: 'bg-card',
};
const toneDot: Record<AnalysisTone, string> = {
  good: 'bg-green',
  bad: 'bg-red',
  warn: 'bg-orange',
  neutral: 'bg-muted-foreground',
};

/** Where a number comes from: readable, not hidden; the source of a financial claim matters. */
function Source({ text }: { text?: string }) {
  if (!text) return null;
  return <div className="px-1 text-[12px] leading-snug text-muted-foreground">{inline(text)}</div>;
}

function BlockTitle({ children }: { children: string }) {
  return <h3 className="mb-2 px-1 text-[17px] font-semibold">{children}</h3>;
}

/**
 * Columns so the rows come out even (4 → one row of 4 or 2 + 2, never 3 + 1):
 * one tile alone takes the row, 2 stay side by side, fours in fours, else threes (5 → 3 + 2).
 */
const wideCols = (n: number) =>
  n === 1 ? 'sm:grid-cols-1' : n === 2 ? '' : n % 4 === 0 ? 'lg:grid-cols-4' : 'lg:grid-cols-3';

/** Key numbers as a compact strip: label and note on the left, the value on the right (like SmallKpis). */
function Tiles({ b }: { b: Of<'tiles'> }) {
  return (
    <div>
      {b.title && <BlockTitle>{b.title}</BlockTitle>}
      <div className={cn('grid grid-cols-1 gap-2 sm:grid-cols-2', wideCols(b.items.length))}>
        {b.items.map((t) => (
          <div key={t.label} className="flex min-w-0 items-baseline gap-3 rounded-[14px] bg-card px-3 py-2">
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] leading-snug text-muted-foreground">{t.label}</span>
              {t.sub && (
                <span className="block text-[12px] leading-snug text-muted-foreground tabular-nums">{t.sub}</span>
              )}
            </span>
            <span className={cn('shrink-0 text-[16px] font-semibold tabular-nums', toneText[t.tone ?? 'neutral'])}>
              {t.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * A table without a card: rows on hairlines. On a phone every row becomes its own small block (first cell as
 * its title, the rest as "column: value"), so nothing hides behind a sideways scroll.
 */
function Table({ b }: { b: Of<'table'> }) {
  const right = new Set(b.numeric ?? []);
  return (
    <div className="min-w-0">
      {b.title && <BlockTitle>{b.title}</BlockTitle>}
      <table className="hidden w-full text-[13px] md:table">
        <thead>
          <tr className="border-b border-separator text-left text-[12px] text-muted-foreground">
            {b.columns.map((c, i) => (
              <th key={i} scope="col" className={cn('px-1 py-1.5 pr-3 font-medium', right.has(i) && 'text-right')}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {b.rows.map((r, i) => (
            <tr key={i} className="border-b border-separator/60 align-top last:border-0">
              {r.map((c, j) => (
                <td
                  key={j}
                  className={cn(
                    'px-1 py-1.5 pr-3',
                    right.has(j) && 'text-right whitespace-nowrap tabular-nums',
                    j === 0 && 'font-medium',
                  )}
                >
                  {inline(c)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="divide-y divide-separator/60 text-[13px] md:hidden">
        {b.rows.map((r, i) => (
          <div key={i} className="space-y-0.5 px-1 py-2">
            <dt className="font-medium">{inline(r[0] ?? '')}</dt>
            {r.slice(1).map((c, j) =>
              c ? (
                <dd key={j} className="flex gap-2">
                  <span className="shrink-0 text-muted-foreground">{b.columns[j + 1]}:</span>
                  <span className="min-w-0">{inline(c)}</span>
                </dd>
              ) : null,
            )}
          </div>
        ))}
      </dl>
    </div>
  );
}

function Callout({ b }: { b: Of<'callout'> }) {
  return (
    <div className={cn('rounded-[18px] px-4 py-3', toneBox[b.tone])}>
      {b.title && <p className={cn('mb-1 text-[15px] font-semibold', toneText[b.tone])}>{inline(b.title)}</p>}
      <Md text={b.text} />
    </div>
  );
}

/** Points for and against: one card, a list of title + text, a coloured dot for the side. */
function Cards({ b }: { b: Of<'cards'> }) {
  return (
    <section className="h-full min-w-0 rounded-[18px] bg-card px-4 pt-3 pb-3">
      {b.title && <h3 className="mb-2 text-[15px] font-semibold">{b.title}</h3>}
      <ul className="space-y-3">
        {b.items.map((c) => (
          <li key={c.title} className="grid grid-cols-[0.5rem_1fr] gap-x-2.5">
            <span aria-hidden className={cn('mt-[0.45rem] size-2 rounded-full', toneDot[c.tone])} />
            <div className="min-w-0">
              <p className="text-[14px] font-semibold">{c.title}</p>
              <Md text={c.text} className="text-muted-foreground" />
              {c.source && <p className="text-[12px] text-muted-foreground">{inline(c.source)}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Cheapest zone green, through to the dearest red; the zone names carry the meaning in words. */
const ZONE_TEXT = ['text-green', 'text-green', 'text-teal', 'text-orange', 'text-red'];
const ZONE_FILL = ['bg-green/35', 'bg-green/20', 'bg-teal/20', 'bg-orange/20', 'bg-red/20'];

/**
 * A price's place on the zone scale (0–1): five equal segments, the open ends as wide as their neighbour's
 * range, so a price below the first boundary still lands inside the first segment.
 */
function scaleX(zones: Of<'zones'>['zones'], price: number): number {
  const n = zones.length;
  const i = Math.max(0, zoneOf(zones, price));
  const z = zones[i]!;
  const near = zones[i === 0 ? 1 : i - 1];
  const width = near && near.from !== null && near.to !== null ? near.to - near.from : 1;
  const from = z.from ?? (z.to ?? 0) - width;
  const to = z.to ?? from + width;
  const t = Math.min(1, Math.max(0, (price - from) / (to - from || 1)));
  return (i + t) / n;
}

/** The five valuation zones as one scale with today's price and the entry ceiling on it, then the details. */
function Zones({ b, currency }: { b: Of<'zones'>; currency: string }) {
  const here = zoneOf(b.zones, b.price);
  const range = (z: (typeof b.zones)[number]) =>
    z.from === null
      ? `do ${fmoney(z.to ?? 0, currency)}`
      : z.to === null
        ? `nad ${fmoney(z.from, currency)}`
        : `${fmoney(z.from, currency)} – ${fmoney(z.to, currency)}`;
  const today = scaleX(b.zones, b.price) * 100;
  const ceiling = scaleX(b.zones, b.ceiling) * 100;
  // labels close together go on opposite sides of their mark, so they don't overlap
  const apart = Math.abs(today - ceiling) < 14;
  return (
    <section className="rounded-[18px] bg-card px-4 pt-3 pb-3">
      <h3 className="text-[15px] font-semibold">Valuační zóny</h3>
      <p className="text-[12px] text-muted-foreground">
        Dnes {fmoney(b.price, currency)} · strop vstupu {fmoney(b.ceiling, currency)}, nad ním nekupuju
      </p>
      <div
        className="relative mx-6 mt-9 mb-9"
        role="img"
        aria-label={`Dnešní cena ${fmoney(b.price, currency)} je v zóně ${b.zones[here]?.name ?? ''}; strop vstupu ${fmoney(b.ceiling, currency)}.`}
      >
        <div className="flex h-3 overflow-hidden rounded-full">
          {b.zones.map((z, i) => (
            <span key={z.name} className={cn('flex-1 border-r-2 border-card last:border-0', ZONE_FILL[i])} />
          ))}
        </div>
        <span
          className={cn(
            'absolute -top-7 text-[12px] font-semibold whitespace-nowrap text-blue',
            apart && today > ceiling ? '' : '-translate-x-1/2',
            apart && today > ceiling && '-translate-x-2',
          )}
          style={{ left: `${today}%` }}
        >
          Dnes {fmoney(b.price, currency, 0)}
          <span
            aria-hidden
            className={cn('mt-0.5 block h-3 w-0.5 bg-blue', apart && today > ceiling ? 'ml-2' : 'mx-auto')}
          />
        </span>
        <span
          className={cn(
            'absolute top-0 text-[12px] whitespace-nowrap text-muted-foreground',
            apart && today > ceiling ? '-translate-x-full' : '-translate-x-1/2',
          )}
          style={{ left: `${ceiling}%` }}
        >
          <span
            aria-hidden
            className={cn(
              'block h-5 w-0 border-l border-dashed border-foreground/70',
              apart && today > ceiling ? 'ml-auto' : 'mx-auto',
            )}
          />
          Strop {fmoney(b.ceiling, currency, 0)}
        </span>
      </div>
      <ol className="divide-y divide-separator/60">
        {b.zones.map((z, i) => (
          <li
            key={z.name}
            className={cn(
              'grid gap-x-3 gap-y-0.5 rounded-lg px-2 py-1.5 text-[13px] md:grid-cols-[9rem_13rem_1fr]',
              i === here && 'bg-raised',
            )}
          >
            <span className={cn('font-semibold', ZONE_TEXT[i])}>
              {z.name}
              {i === here && <span className="ml-2 font-medium text-blue">dnes</span>}
            </span>
            <span className="tabular-nums">{range(z)}</span>
            <span className="text-muted-foreground">
              {inline(z.text)}
              {z.support && <span className="block text-foreground">{inline(z.support)}</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Scores out of 10 as bars, each with its meaning in a word (colour alone is not enough). */
function Scores({ b }: { b: Of<'scores'> }) {
  return (
    <Panel
      heading="h3"
      title="Hodnocení"
      aside={
        <span>
          Celkové skóre{' '}
          <span className="text-[15px] font-semibold text-foreground tabular-nums">
            {b.total.toLocaleString('cs-CZ')}
          </span>{' '}
          / 10
        </span>
      }
    >
      <div className="space-y-2 pt-1 pb-2">
        {b.items.map((s) => {
          const good = s.inverted ? 10 - s.value : s.value;
          const color = good >= 7 ? 'bg-green' : good >= 5 ? 'bg-orange' : 'bg-red';
          const word = s.inverted
            ? s.value >= 6
              ? 'vysoké'
              : s.value >= 4
                ? 'střední'
                : 'nízké'
            : good >= 7
              ? 'silné'
              : good >= 5
                ? 'průměrné'
                : 'slabé';
          return (
            <div
              key={s.label}
              className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 text-[13px] md:grid-cols-[13rem_1fr_7rem]"
            >
              <span>
                {s.label}
                {s.inverted && <span className="text-[12px] text-muted-foreground"> (víc = horší)</span>}
              </span>
              <span className="order-3 col-span-2 h-2 overflow-hidden rounded-full bg-raised md:order-none md:col-span-1">
                <span
                  className={cn('block h-full rounded-full', color)}
                  style={{ width: `${Math.max(0, Math.min(10, s.value)) * 10}%` }}
                />
              </span>
              <span className="text-right tabular-nums">
                <span className="font-semibold">{s.value.toLocaleString('cs-CZ')}</span>
                <span className="text-muted-foreground"> · {word}</span>
              </span>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

const nf = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 1 });
const draft = (n: number) => String(n).replace('.', ',');

/**
 * A slider with its value as an editable number beside it (for a precise value); on a phone the label and
 * number sit above a full-width track.
 */
function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  unit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  unit: string;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 text-[13px] md:grid-cols-[9rem_1fr_6rem]">
      <span className="text-muted-foreground">{label}</span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="order-3 col-span-2 h-6 accent-blue md:order-none md:col-span-1"
      />
      <span className="flex items-center justify-end gap-1">
        <Input
          aria-label={`${label}, přesně`}
          inputMode="decimal"
          value={text ?? draft(value)}
          onChange={(e) => {
            setText(e.target.value);
            const n = parseNumber(e.target.value);
            if (n !== null && n >= min && n <= max) onChange(n);
          }}
          onBlur={() => setText(null)}
          className="h-7 w-16 px-2 text-right tabular-nums"
        />
        <span className="w-3 text-muted-foreground">{unit}</span>
      </span>
    </div>
  );
}

/** At or over the 10 % a year goal green, a positive return orange, a loss red. */
const tone = (v: number) => (!Number.isFinite(v) ? '' : v >= 0.1 ? 'text-green' : v >= 0 ? 'text-orange' : 'text-red');

/** Pick a scenario, move growth and exit P/E, set your own buy price: the yearly return is the answer. */
function Calculator({ b, currency }: { b: Of<'calculator'>; currency: string }) {
  const first = b.presets.find((p) => p.name === b.initial) ?? b.presets[0];
  const [preset, setPreset] = useState(first?.name ?? '');
  const [growth, setGrowth] = useState(first?.growth ?? 10);
  const [pe, setPe] = useState(first?.pe ?? 20);
  const [buy, setBuy] = useState(draft(b.price));
  const own = parseNumber(buy);
  const valid = own !== null && own > 0;
  const hold = b.hold ?? b.years;
  const r = valid
    ? scenario({ price: own, eps: b.eps, years: b.years, hold: b.hold, dividend: dividendOf(b) }, growth, pe)
    : null;
  const story = b.presets.find((p) => p.name === preset && p.growth === growth && p.pe === pe)?.story;
  const pick = (name: string) => {
    const p = b.presets.find((x) => x.name === name);
    if (!p) return;
    setPreset(p.name);
    setGrowth(p.growth);
    setPe(p.pe);
  };
  return (
    <Panel
      heading="h3"
      title="Kalkulátor očekávaného výnosu"
      aside={`EPS dnes ${fmoney(b.eps, currency)} · ${nf.format(hold)} roky · dividenda ${fmoney(dividendOf(b), currency)} na akcii`}
    >
      <div className="grid gap-5 pt-2 pb-3 lg:grid-cols-[3fr_auto_2fr]">
        <div className="space-y-3">
          <Tabs value={story ? preset : ''} onValueChange={pick}>
            <TabsList aria-label="Scénář">
              {b.presets.map((p) => (
                <TabsTrigger key={p.name} value={p.name} className="px-3">
                  {p.name}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Slider label="Růst EPS ročně" value={growth} min={-10} max={40} step={0.5} onChange={setGrowth} unit="%" />
          <Slider label="P/E na konci" value={pe} min={5} max={50} step={0.5} onChange={setPe} unit="×" />
          <label className="grid grid-cols-[1fr_auto] items-center gap-3 text-[13px] md:grid-cols-[9rem_1fr]">
            <span className="text-muted-foreground">Moje nákupní cena</span>
            <span>
              <Input
                inputMode="decimal"
                value={buy}
                aria-invalid={!valid}
                aria-describedby={valid ? undefined : 'calc-buy-error'}
                onChange={(e) => setBuy(e.target.value)}
                className="h-8 w-32 tabular-nums aria-[invalid=true]:border-red"
              />
              {!valid && (
                <span id="calc-buy-error" className="mt-1 block text-[12px] text-red">
                  Zadej cenu větší než 0.
                </span>
              )}
            </span>
          </label>
          <p className="min-h-5 text-[13px] text-muted-foreground">{story ?? 'Vlastní nastavení.'}</p>
        </div>
        {/* a thin line between the inputs and the answer, side by side only (like Portfolio → Rozložení) */}
        <div aria-hidden className="hidden w-px bg-separator lg:block" />
        <div className="self-start lg:px-1" aria-live="polite">
          <div className="text-[12px] text-muted-foreground">Výnos ročně včetně dividend · cíl 10–25 %</div>
          <div
            className={cn('text-[34px] leading-tight font-bold tracking-[-0.02em] tabular-nums', r && tone(r.withDiv))}
          >
            {r ? fpct(r.withDiv) : '—'}
          </div>
          <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-[13px]">
            <dt className="text-muted-foreground">Jen cena, ročně</dt>
            <dd className="text-right tabular-nums">{r ? fpct(r.yearly) : '—'}</dd>
            <dt className="text-muted-foreground">Celkem za {nf.format(hold)} roky</dt>
            <dd className="text-right tabular-nums">{r ? fpct(r.total) : '—'}</dd>
            <dt className="text-muted-foreground">Cena na konci</dt>
            <dd className="text-right tabular-nums">
              {r ? `${fmoney(r.target, currency)} (EPS ${fmoney(r.epsEnd, currency)})` : '—'}
            </dd>
          </dl>
        </div>
      </div>
    </Panel>
  );
}

/** A chart with a text summary of its data for screen readers. */
function Chart({
  title,
  summary,
  legend,
  children,
}: {
  title: string;
  summary: string;
  legend?: ReactNode;
  children: ReactNode;
}) {
  return (
    <figure className="m-0">
      <ChartBox title={title} legendExtra={legend}>
        {children}
      </ChartBox>
      <figcaption className="sr-only">{summary}</figcaption>
    </figure>
  );
}

export function Block({ b, currency }: { b: AnalysisBlock; currency: string }) {
  const body = (() => {
    switch (b.type) {
      case 'text':
        return <Md text={b.text} className="px-1" />;
      case 'tiles':
        return <Tiles b={b} />;
      case 'table':
        return <Table b={b} />;
      case 'callout':
        return <Callout b={b} />;
      case 'cards':
        return <Cards b={b} />;
      case 'bars':
        return (
          <Chart
            title={`${b.title} (${b.unit})`}
            summary={chartSummary(b, currency)}
            legend={
              b.points.some((p) => p.forecast) && (
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <span className="inline-block size-2.5 rounded-sm border border-dashed border-blue" /> výhled firmy,
                  ne výsledek
                </span>
              )
            }
          >
            <BarsChart block={b} />
          </Chart>
        );
      case 'line':
        return (
          <Chart title={`${b.title} (${b.unit})`} summary={chartSummary(b, currency)}>
            <LineChart block={b} />
          </Chart>
        );
      case 'price':
        return (
          <Chart title={b.title} summary={chartSummary(b, currency)}>
            <PriceChart block={b} currency={currency} />
          </Chart>
        );
      case 'zones':
        return <Zones b={b} currency={currency} />;
      case 'scores':
        return <Scores b={b} />;
      case 'calculator':
        return <Calculator b={b} currency={currency} />;
    }
  })();
  return (
    <div className="space-y-1">
      {body}
      <Source text={b.source} />
    </div>
  );
}
