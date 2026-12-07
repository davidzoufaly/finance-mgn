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
import { reconcile } from '@/lib/t212';
import { Hero, SmallKpis, Tile } from '../widgets';
import { Heatmap } from './Heatmap';
import { Positions } from './Positions';
import { T212Panel } from './T212Panel';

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

/** the chart palette by name (the --ts-chart-* variables exist only inside charts) */
const PALETTE = ['var(--color-blue)', 'var(--color-orange)', 'var(--color-green)', 'var(--color-purple)', 'var(--color-teal)', 'var(--color-red)'];
const chartColor = (i: number) => PALETTE[i % PALETTE.length]!;

/**
 * A ring of shares (e.g. the portfolio by currency, by Kč value), in the chart palette's order, with each
 * slice's % written just outside it (slices under 2 % stay unlabelled).
 */
function CurrencyRing({ parts }: { parts: number[] }) {
  const total = parts.reduce((a, p) => a + Math.max(0, p), 0);
  if (!total) return null;
  const r = 24;
  const c = 2 * Math.PI * r;
  const shares = parts.map((p) => Math.max(0, p) / total);
  const lens = shares.map((f) => f * c);
  // each slice's start along the ring, and the angle of its middle (0 = top, clockwise)
  const starts = lens.map((_, i) => lens.slice(0, i).reduce((a, l) => a + l, 0));
  const mid = (i: number) => ((starts[i]! + lens[i]! / 2) / c) * 2 * Math.PI;
  return (
    // a margin around the ring for the labels
    <svg viewBox="-18 -8 100 80" className="h-32 w-40 shrink-0 overflow-visible" aria-hidden>
      <g transform="rotate(-90 32 32)">
        {lens.map((len, i) => (
          <circle
            // biome-ignore lint/suspicious/noArrayIndexKey: parts follow the list order
            key={i}
            cx="32"
            cy="32"
            r={r}
            fill="none"
            stroke={chartColor(i)}
            strokeWidth="14"
            strokeDasharray={`${len} ${c - len}`}
            strokeDashoffset={-starts[i]!}
          />
        ))}
      </g>
      {shares.map((f, i) => {
        if (f < 0.02) return null;
        // just outside the ring, anchored away from it on the left / right side
        const out = r + 7 + 3.5;
        const x = 32 + out * Math.sin(mid(i));
        const y = 32 - out * Math.cos(mid(i));
        const side = Math.sin(mid(i));
        return (
          <text
            // biome-ignore lint/suspicious/noArrayIndexKey: parts follow the list order
            key={i}
            x={x}
            y={y}
            textAnchor={side > 0.3 ? 'start' : side < -0.3 ? 'end' : 'middle'}
            dominantBaseline="central"
            fill="var(--color-foreground)"
            fontSize="8.5"
            fontWeight="600"
          >
            {Math.round(f * 100)} %
          </text>
        );
      })}
    </svg>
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
}: {
  data: PortfolioData;
  /** the day shown (today, or 31. 12. of a past year) */
  asOf: string;
  today: string;
  year: number;
  range: Range;
  onRange: (r: Range) => void;
}) {
  const pos = useMemo(() => buildPositions(data, asOf, today), [data, asOf, today]);
  const incomeTotal = useMemo(() => cashInCzk(data, asOf).reduce((a, c) => a + c.amountCzk, 0), [data, asOf]);
  const incomeYear = useMemo(() => incomeInYear(data, year), [data, year]);
  const t = useMemo(() => portfolioTotals(pos, incomeTotal), [pos, incomeTotal]);
  const ret = useMemo(() => returns(data, asOf, today), [data, asOf, today]);
  const realized = useMemo(() => realizedInYear(pos, year), [pos, year]);
  const usdRate = fxOn(data, 'USD', asOf);
  // Trading 212: tickers without a Yahoo symbol, and quantities that don't match T212's own
  const warnings = useMemo(() => {
    const t212 = data.t212;
    if (!t212?.configured) return pos.warnings;
    const unmapped = t212.instruments
      .filter((i) => !i.yahoo)
      .map((i) => `${i.name || i.ticker}: chybí symbol na Yahoo (cena podle nákupu)`);
    return [
      ...pos.warnings,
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

  return (
    <div className="space-y-2.5">
      {/* the whole portfolio, big and centred like Přehled's net worth */}
      <Hero label={closed ? `Hodnota k 31. 12. ${asOf.slice(0, 4)}` : 'Hodnota portfolia'} value={fczk(t.value)}>
        {/* today's change (a past year: the change on its 31. 12.), then the value in dollars — like Přehled's lines */}
        <p className={`text-[13px] tabular-nums ${toneText(t.dayGain)}`}>
          {closed ? 'Změna 31. 12.' : 'Dnes'} {signed(fczk(t.dayGain), t.dayGain)} · {pct(t.dayPct)}
        </p>
        {Number.isFinite(usdRate) && (
          <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{fmoney(t.value / usdRate, 'USD', 0)}</p>
        )}
      </Hero>

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-3">
        <Tile
          label={t.unrealized < 0 ? 'Nerealizovaná ztráta' : 'Nerealizovaný zisk'}
          value={signed(fczk(t.unrealized), t.unrealized)}
          sub={pct(t.cost ? t.unrealized / t.cost : Number.NaN)}
        />
        <Tile
          label="Podle měny"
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
                <CurrencyRing parts={t.byCurrency.map((c) => c.czk)} />
              </span>
            ) : (
              '—'
            )
          }
        />
        {/* own money in: purchases − sales − dividends that came back; the held positions' purchase price apart */}
        <Tile
          label="Vloženo"
          value={fczk(money.net)}
          sub={
            <>
              <span className="block truncate">Nákupy {fczk(money.buys)}</span>
              <span className="block truncate">Prodeje {signed(fczk(-money.sells), -money.sells)}</span>
              <span className="block truncate">Dividendy po dani {signed(fczk(-money.income), -money.income)}</span>
              <span className="block truncate">Nákupní cena pozic {fczk(t.cost)}</span>
            </>
          }
        />
      </div>
      {!closed && data.pricesAsOf && (
        <p
          className={`-mt-1 px-1 text-[11px] ${pricesOld || missing.length ? 'text-orange' : 'text-muted-foreground'}`}
        >
          Ceny k {when.format(new Date(data.pricesAsOf))}
          {pricesOld && ' · ceny jsou starší než den (Yahoo neodpovídá?), zkus Obnovit ceny'}
          {missing.length > 0 && ` · bez aktuální ceny: ${missing.join(', ')}`}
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

      <SmallKpis
        cells={[
          { label: 'Výnos p.a.', value: pct(ret.pa) },
          { label: 'MSCI World p.a.', value: pct(ret.msciPa) },
          { label: 'S&P 500 p.a.', value: pct(ret.sp500Pa) },
          { label: 'Zisk celkem', value: signed(fczk(t.gain), t.gain) },
          { label: 'Od začátku', value: pct(t.gainPct) },
        ]}
      />
      <SmallKpis
        cells={[
          { label: 'Proti MSCI World', value: signed(fczk(ret.vsMsci), ret.vsMsci) },
          { label: 'Proti S&P 500', value: signed(fczk(ret.vsSp500), ret.vsSp500) },
          {
            label: `Dividendy ${year}`,
            value: signed(fczk(incomeYear), incomeYear),
          },
          {
            label: 'Dividendy celkem',
            value: signed(fczk(incomeTotal), incomeTotal),
          },
          {
            label: `Realizovaný zisk ${year}`,
            value: signed(fczk(realized), realized),
          },
        ]}
      />
      {/* how much of the gain the exchange rates made (incl. the broker's margin when converting) */}
      <SmallKpis
        cells={[
          {
            label: 'Vliv měny',
            value: signed(fczk(t.fxEffect), t.fxEffect),
            sub: t.spread ? `z toho přirážka Fio ${signed(fczk(-t.spread), -t.spread)}` : undefined,
          },
          ...t.fxByCurrency.map((c) => ({
            label: `Vliv ${c.currency}`,
            value: signed(fczk(c.value), c.value),
          })),
          cash ? { label: 'Hotovost T212', value: fmoney(cash.available, cash.currency, 0) } : null,
        ]}
      />
      <div className="grid gap-2.5 lg:grid-cols-[2fr_1fr]">
        <ChartBox
          title={`Pozice · velikost podle hodnoty, barva podle ${closed ? 'změny 31. 12.' : 'dnešní změny'}`}
        >
          <Heatmap positions={pos.open} />
        </ChartBox>
        <ChartBox title="Rozložení · tis. Kč" legend={donut.map((d) => d.label)}>
          <Pie rows={donut} label="Rozložení portfolia" height={260} donut />
        </ChartBox>
      </div>
      <Positions open={pos.open} closed={pos.closed} />
      {warnings.length > 0 && <p className="px-1 text-[11px] text-orange">{warnings.join(' · ')}</p>}
      <T212Panel status={data.t212} />
    </div>
  );
}
