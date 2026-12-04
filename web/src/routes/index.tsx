import { createFileRoute } from '@tanstack/react-router';
import { type ReactNode, useMemo, useState } from 'react';
import { type Bar, ChartBox, GroupedBars, HBars, Lines, Pie, type SeriesRow } from '../components/charts';
import { ACTUAL, PLAN, planStory, planTrack } from '../lib/planTrack';
import { Section } from '../components/shell/Section';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '../components/shell/PageHeader';
import { type Kpi, KpiStrip, ratioTone, type Tone } from '../components/widgets';
import { useFinance } from '../lib/api';
import { type CategoryPick, closedMonths, type FlowKpis, MONTHS_SHORT, overview, quarterSnapshot, snapshotTotals, yearEndSnapshot } from '../lib/calc';
import { fczk, fk, fpct, signed, fdate } from '../lib/format';
import { cn } from '../lib/utils';
import { useToday, useYear } from '../lib/year';

export const Route = createFileRoute('/')({ component: OverviewPage });

/** Unit of the tiles and charts inside sections (the hero, cards and section summaries are in Kč). */
const UNIT = 'v tis. Kč';
const Q = ['Q1', 'Q2', 'Q3', 'Q4'];
/** overview numbers are in thousands of CZK; the hero, key cards and section headers show whole CZK */
const czk = (k: number) => fczk(k * 1000);

function ChartGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">{children}</div>;
}

/**
 * Plan vs. reality as a story: cumulative actual against a straight plan line, with one sentence
 * on top ("97,9 % plánu k dnešku · z ročního plánu zbývá 114,4").
 */
function PlanTrackBox({
  title,
  labels,
  values,
  done,
  plan,
  planYtd,
  ytd,
  higherIsBetter = false,
  wide = false,
}: {
  /** take two grid columns */
  wide?: boolean;
  title: string;
  labels: readonly string[];
  values: readonly number[];
  done: number;
  plan: number;
  planYtd: number;
  ytd: number;
  higherIsBetter?: boolean;
}) {
  const rows = planTrack(labels, values, plan, done);
  const st = planStory(ytd, planYtd, plan, higherIsBetter);
  return (
    <div className={cn('min-w-0', wide && 'md:col-span-2')}>
    <ChartBox title={title} legend={[PLAN, ACTUAL]}>
      <p className="mb-1 text-sm tabular-nums">
        <span className={cn('font-semibold', Number.isFinite(st.ratio) ? (st.good ? 'text-green' : 'text-red') : 'text-muted-foreground')}>
          {Number.isFinite(st.ratio) ? fpct(st.ratio) : '—'}
        </span>{' '}
        <span className="text-muted-foreground">plánu k dnešku</span>
        <span className="text-muted-foreground"> · {st.rest.label} </span>
        <span className="font-medium">{fk(st.rest.value)}</span>
      </p>
      <Lines rows={rows} series={[PLAN, ACTUAL]} label={title} height={170} />
    </ChartBox>
    </div>
  );
}

const flowCells = (name: string, k: FlowKpis, higherIsBetter: boolean): Kpi[] => [
  { label: `${name} plán`, value: fk(k.plan) },
  { label: `${name} plán YTD`, value: fk(k.planYtd) },
  { label: `${name} YTD`, value: fk(k.ytd) },
  { label: `${name} AVG M`, value: fk(k.avgM) },
  { label: `${name} AVG Q`, value: fk(k.avgQ) },
  ...k.quarters.map((v, i) => ({ label: `${name} ${Q[i]}`, value: fk(v) })),
  { label: `${name} QTD/plán QTD`, value: fpct(k.qtdVsPlanQtd), tone: ratioTone(k.qtdVsPlanQtd, higherIsBetter) },
  { label: `${name} YTD/plán`, value: fpct(k.ytdVsPlan) },
  { label: `${name} YTD/plán YTD`, value: fpct(k.ytdVsPlanYtd), tone: ratioTone(k.ytdVsPlanYtd, higherIsBetter) },
];

const flowCharts = (name: string, k: FlowKpis) => ({
  quarters: Q.map((q, i) => ({ label: `${name} ${q}`, value: k.quarters[i] ?? 0 })),
});

const pickCell = (label: string, p: CategoryPick | undefined, fmt: (n: number) => string): Kpi => ({
  label,
  value: p ? `${p.row.category.id} - ${p.row.category.name}` : '—',
  sub: p ? fmt(p.value) : undefined,
});

const signTone = (n: number): Tone => (!Number.isFinite(n) ? 'neutral' : n >= 0 ? 'good' : 'bad');
const toneClass: Record<Tone, string> = { good: 'text-green', bad: 'text-red', neutral: 'text-muted-foreground' };

/** One of the up-front key cards. */
function KeyCard({ label, value, sub, badge, tone }: { label: string; value: ReactNode; sub?: ReactNode; badge?: ReactNode; tone: Tone }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-[18px] bg-card p-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-xs text-muted-foreground">{label}</span>
        {badge !== undefined && <span className={cn('shrink-0 text-xs font-semibold tabular-nums', toneClass[tone])}>{badge}</span>}
      </div>
      <div className="truncate text-[22px] leading-tight font-bold tracking-[-0.02em] tabular-nums">{value}</div>
      {sub && <div className="truncate text-xs text-muted-foreground tabular-nums">{sub}</div>}
    </div>
  );
}

// helper tab rows 1–5 / 7–11, 1:1: a 0 is #N/A (a gap); ušetřeno = příjmy − výdaje, poměr = ušetřeno / příjmy
const savingsSeries = (points: { x: string; e: number; n: number }[]) => {
  const rows: SeriesRow[] = [];
  const ratio: SeriesRow[] = [];
  for (const { x, e, n } of points) {
    const ex = e === 0 ? Number.NaN : e;
    const nx = n === 0 ? Number.NaN : n;
    const saved = nx - ex;
    rows.push({ x, series: 'Výdaje', value: ex }, { x, series: 'Příjmy', value: nx }, { x, series: 'Ušetřeno', value: saved });
    ratio.push({ x, series: 'Poměr ušetřeno', value: saved / nx });
  }
  return { rows, ratio: { series: 'Poměr ušetřeno', rows: ratio } };
};
const SAVINGS = ['Výdaje', 'Příjmy', 'Ušetřeno'];
const SAVINGS_LEGEND = [...SAVINGS, 'Poměr ušetřeno'];

function OverviewPage() {
  const year = useYear();
  const state = useFinance(year);
  const now = useToday();
  const o = useMemo(() => overview(state, now), [state, now]);
  const g = o.growth;
  const s = o.savings;
  const b = o.budget;
  const inv = o.investments;
  const exp = flowCharts('Výdaje', o.expenses);
  const inc = flowCharts('Příjmy', o.incomes);

  const quarterVs = useMemo<SeriesRow[]>(
    () =>
      Q.flatMap((q, i) => [
        { x: q, series: 'Výdaje', value: o.expenses.quarters[i] ?? 0 },
        { x: q, series: 'Příjmy', value: o.incomes.quarters[i] ?? 0 },
      ]),
    [o],
  );

  const monthly = useMemo(
    () => savingsSeries(o.monthly.map((m, i) => ({ x: MONTHS_SHORT[i] ?? m.month, e: m.expenses, n: m.incomes }))),
    [o],
  );
  // only finished quarters: a quarter in progress would look like a collapse
  const quarterly = useMemo(() => {
    const done = Math.floor(closedMonths(year, now) / 3);
    return savingsSeries(
      Q.slice(0, done).map((q, i) => ({ x: q, e: o.expenses.quarters[i] ?? 0, n: o.incomes.quarters[i] ?? 0 })),
    );
  }, [o, year, now]);

  // asset types: pie for the latest snapshot, stacked bars for year start + each quarter
  const types = o.netWorth.byType;
  const typeBars = useMemo<SeriesRow[]>(() => {
    const points = [
      { x: `${year - 1}-Q4`, snap: quarterSnapshot(state.snapshots, year - 1, 4) },
      ...Q.map((q, i) => ({ x: `${year}-${q}`, snap: quarterSnapshot(state.snapshots, year, i + 1) })),
    ];
    return points
      .filter((p) => p.snap)
      .flatMap((p) => snapshotTotals(p.snap).byType.filter((t) => t.value > 0).map((t) => ({ x: p.x, series: t.type, value: t.value })));
  }, [state.snapshots, year]);
  const typeNames = [...new Set(typeBars.map((r) => r.series))];


  const growthTone = ratioTone(g.ytdVsPlanYtd, true);
  // the year picker moves net worth to that year's last snapshot
  const netWorthDate = yearEndSnapshot(state.snapshots, year)?.date;
  // main chart granularity (the sheet has both), remembered between visits
  const [byQuarter, setByQuarterState] = useState(() => {
    try {
      return localStorage.getItem('prehled-chart') === 'q';
    } catch {
      return false;
    }
  });
  const setByQuarter = (q: boolean) => {
    setByQuarterState(q);
    try {
      localStorage.setItem('prehled-chart', q ? 'q' : 'm');
    } catch {
      // private mode: don't remember
    }
  };

  return (
    <div>
      <PageHeader title="Přehled" />

      {/* hero: net worth and its growth vs. the growth goal */}
      <section aria-label="Čisté jmění" className="mb-6 text-center">
        <p className="text-[13px] text-muted-foreground">
          Čisté jmění
          {netWorthDate && <span className="tabular-nums"> · stav k {fdate(netWorthDate)}</span>}
        </p>
        <p className="my-1 text-[46px] leading-tight font-bold tracking-[-0.04em] tabular-nums">{czk(o.netWorth.netWorth)}</p>
        <p className={cn('text-[13px] tabular-nums', toneClass[growthTone])}>
          {Number.isFinite(g.ytd) ? `Růst letos ${signed(czk(g.ytd), g.ytd)}` : 'Růst letos —'}
          {' · '}
          {fpct(g.ytdVsPlanYtd)} plánu YTD
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">cíl růstu {czk(g.plan)} za rok</p>
      </section>

      {/* key cards */}
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <KeyCard
          label="Výdaje YTD"
          value={czk(o.expenses.ytd)}
          sub={`plán YTD ${czk(o.expenses.planYtd)}`}
          badge={fpct(o.expenses.ytdVsPlanYtd)}
          tone={ratioTone(o.expenses.ytdVsPlanYtd, false)}
        />
        <KeyCard
          label="Příjmy YTD"
          value={czk(o.incomes.ytd)}
          sub={`plán YTD ${czk(o.incomes.planYtd)}`}
          badge={fpct(o.incomes.ytdVsPlanYtd)}
          tone={ratioTone(o.incomes.ytdVsPlanYtd, true)}
        />
        <KeyCard
          label="Ušetřeno YTD"
          value={czk(s.savedYtd)}
          sub={`cíl ${fpct(s.goal)} příjmů · průměr ${czk(s.savedAvgM)} / měs.`}
          badge={fpct(s.savedRatioYtd)}
          tone={ratioTone(s.savedRatioYtd / s.goal, true)}
        />
        <KeyCard
          label="Investice YTD"
          value={czk(inv.ytd)}
          sub={`plán ${czk(inv.plan)} · průměr ${czk(inv.avgM)} / měs.`}
          badge={fpct(inv.ytdVsPlanYtd)}
          tone={ratioTone(inv.ytdVsPlanYtd, true)}
        />
      </div>

      <div className="mb-6">
        <ChartBox
          title={`${byQuarter ? 'Po čtvrtletích' : 'Po měsících'} (tis. Kč, poměr ušetřeno vpravo)`}
          legend={SAVINGS_LEGEND}
          actions={
            <Tabs value={byQuarter ? 'q' : 'm'} onValueChange={(v) => setByQuarter(v === 'q')}>
              <TabsList className="h-7">
                <TabsTrigger value="m" className="px-2.5 text-xs">
                  Měsíce
                </TabsTrigger>
                <TabsTrigger value="q" className="px-2.5 text-xs">
                  Čtvrtletí
                </TabsTrigger>
              </TabsList>
            </Tabs>
          }
        >
          {/* key: a fresh chart per granularity, so axes and labels don't animate between them */}
          <Lines
            key={byQuarter ? 'q' : 'm'}
            rows={(byQuarter ? quarterly : monthly).rows}
            ratio={(byQuarter ? quarterly : monthly).ratio}
            series={SAVINGS}
            label={`Výdaje, příjmy, ušetřeno a poměr ušetřeno po ${byQuarter ? 'čtvrtletích' : 'měsících'}`}
            height={300}
            labels
          />
        </ChartBox>
      </div>

      <div className="space-y-8">
        <Section note={UNIT} id="prehled-vydaje" title="Výdaje" summary={czk(o.expenses.ytd)}>
          <KpiStrip cells={flowCells('Výdaje', o.expenses, false)} />
          <ChartGrid>
            <ChartBox title="Po čtvrtletích">
              <HBars rows={exp.quarters} label="Výdaje po čtvrtletích" />
            </ChartBox>
            <PlanTrackBox
              wide
              title="Výdaje proti plánu"
              labels={MONTHS_SHORT}
              values={o.monthly.map((m) => m.expenses)}
              done={closedMonths(year, now)}
              plan={o.expenses.plan}
              planYtd={o.expenses.planYtd}
              ytd={o.expenses.ytd}
            />
          </ChartGrid>
        </Section>

        <Section note={UNIT} id="prehled-prijmy" title="Příjmy" summary={czk(o.incomes.ytd)}>
          <KpiStrip cells={flowCells('Příjmy', o.incomes, true)} />
          <ChartGrid>
            <ChartBox title="Po čtvrtletích">
              <HBars rows={inc.quarters} label="Příjmy po čtvrtletích" />
            </ChartBox>
            <PlanTrackBox
              title="Příjmy proti plánu"
              labels={MONTHS_SHORT}
              values={o.monthly.map((m) => m.incomes)}
              done={closedMonths(year, now)}
              plan={o.incomes.plan}
              planYtd={o.incomes.planYtd}
              ytd={o.incomes.ytd}
              higherIsBetter
            />
            <ChartBox title="Příjmy vs. výdaje po čtvrtletích" legend={['Výdaje', 'Příjmy']}>
              <GroupedBars rows={quarterVs} series={['Výdaje', 'Příjmy']} label="Příjmy vs. výdaje po čtvrtletích" />
            </ChartBox>
          </ChartGrid>
        </Section>

        <Section note={UNIT} id="prehled-uspory" title="Úspory" summary={czk(s.savedYtd)}>
          <KpiStrip
            cells={[
              { label: 'Poměr utraceno QTD', value: fpct(s.spentRatioQtd) },
              { label: 'Poměr ušetřeno QTD', value: fpct(s.savedRatioQtd) },
              { label: 'Ušetřeno QTD', value: fk(s.savedQtd) },
              { label: 'Poměr utraceno YTD', value: fpct(s.spentRatioYtd) },
              { label: 'Cíl ušetřit', value: fpct(s.goal) },
              { label: 'Poměr ušetřeno YTD', value: fpct(s.savedRatioYtd) },
              { label: 'Ušetřeno YTD', value: fk(s.savedYtd) },
              { label: 'Ušetřeno AVG M', value: fk(s.savedAvgM) },
              { label: 'Trend šetření QTD vs YTD', value: fpct(s.trend), tone: signTone(s.trend) },
              { label: 'Cíl ušetřeno / Poměr ušetřeno YTD', value: fpct(s.goalGap), tone: signTone(s.goalGap) },
            ]}
          />
        </Section>

        <Section note={UNIT} id="prehled-investice" title="Investice" summary={czk(inv.ytd)}>
          <KpiStrip
            cells={[
              { label: 'Investice Plán', value: fk(inv.plan) },
              { label: 'Investice YTD', value: fk(inv.ytd) },
              { label: 'Investice AVG M', value: fk(inv.avgM) },
              { label: 'Investice AVG Q', value: fk(inv.avgQ) },
              ...inv.quarters.map((v, i) => ({ label: `Investice ${Q[i]}`, value: fk(v) })),
              { label: 'Investice YTD/Plán', value: fpct(inv.ytdVsPlan) },
              { label: 'Investice YTD/Plán YTD', value: fpct(inv.ytdVsPlanYtd), tone: ratioTone(inv.ytdVsPlanYtd, true) },
            ]}
          />
          <ChartGrid>
            <ChartBox title="Po čtvrtletích">
              <HBars rows={Q.map((q, i) => ({ label: `Investice ${q}`, value: inv.quarters[i] ?? 0 }))} label="Investice po čtvrtletích" />
            </ChartBox>
          </ChartGrid>
        </Section>

        <Section note={UNIT} id="prehled-majetek" title="Majetek" summary={czk(o.netWorth.netWorth)}>
          {/* two rows on the same auto-fill columns, so they line up: totals + growth vs. plan, then growth by period */}
          <KpiStrip
            cells={[
              { label: 'Aktiva Celkem', value: fk(o.netWorth.assets) },
              { label: 'Likvidní Aktiva', value: fk(o.netWorth.liquid) },
              { label: 'Pasiva Celkem', value: fk(o.netWorth.property) },
              { label: 'Net Worth', value: fk(o.netWorth.netWorth) },
              { label: 'Růst YTD / Plán', value: fpct(g.ytdVsPlan), tone: ratioTone(g.ytdVsPlan, true) },
              { label: 'Růst YTD - plán', value: fk(g.overPlan), tone: signTone(g.overPlan) },
              { label: 'Růst YTD/Plán YTD', value: fpct(g.ytdVsPlanYtd), tone: ratioTone(g.ytdVsPlanYtd, true) },
              { label: 'Růst Y/Y', value: fpct(g.yoy) },
            ]}
          />
          <KpiStrip
            cells={[
              { label: 'Růst plán', value: fk(g.plan) },
              { label: 'Růst YTD', value: fk(g.ytd) },
              { label: 'Růst YTD %', value: fpct(g.ytdPct) },
              { label: 'Růst AVG M', value: fk(g.avgM) },
              { label: 'Růst AVG Q', value: fk(g.avgQ) },
              ...g.quarters.map((v, i) => ({ label: `Růst ${Q[i]}`, value: fk(v) })),
            ]}
          />
          <ChartGrid>
            <ChartBox title="Růst po čtvrtletích">
              <HBars rows={Q.map((q, i) => ({ label: `Růst ${q}`, value: g.quarters[i] ?? 0 }))} label="Růst po čtvrtletích" />
            </ChartBox>
            <PlanTrackBox
              title="Růst majetku proti cíli"
              labels={Q}
              values={g.quarters.map((v) => (Number.isFinite(v) ? v : 0))}
              done={g.quartersDone}
              plan={g.plan}
              planYtd={(g.plan / 4) * g.quartersDone}
              ytd={g.ytd}
              higherIsBetter
            />
            <ChartBox title="Aktiva podle typu" legend={types.filter((t) => t.value > 0).map((t) => t.type)}>
              <Pie rows={types.map((t): Bar => ({ label: t.type, value: t.value }))} label="Aktiva podle typu" height={190} />
            </ChartBox>
          </ChartGrid>
          <ChartBox title="Aktiva podle typu po čtvrtletích" legend={typeNames}>
            <GroupedBars rows={typeBars} series={typeNames} label="Aktiva podle typu po čtvrtletích" height={220} stacked />
          </ChartBox>
        </Section>

        <Section
          note={UNIT}
          id="prehled-rozpocet"
          title="Rozpočet"
          summary={Number.isFinite(b.overCountYtd) ? `${b.overCountYtd} nad plánem` : '—'}
        >
          <KpiStrip
            cells={[
              { label: 'Počet kat. přes budget YTD', value: Number.isFinite(b.overCountYtd) ? b.overCountYtd : '—' },
              { label: 'Počet kat. přes budget QTD', value: Number.isFinite(b.overCountQtd) ? b.overCountQtd : '—' },
              pickCell('Top kat. přes budget QTD ABS', b.topOverQtdAbs, fk),
              pickCell('Top kat. přes budget QTD REL', b.topOverQtdRel, fpct),
              pickCell('Top kat. přes budget YTD ABS', b.topOverYtdAbs, fk),
              pickCell('Top kat. přes budget YTD REL', b.topOverYtdRel, fpct),
              pickCell('Top kat. pod budget YTD ABS', b.topUnderYtdAbs, fk),
            ]}
          />
        </Section>

      </div>
    </div>
  );
}
