import { createFileRoute } from '@tanstack/react-router';
import { type ReactNode, useMemo } from 'react';
import { type Bar, ChartBox, GroupedBars, HBars, Lines, Pie, type SeriesRow, VBars } from '../components/charts';
import { type Kpi, KpiStrip, ratioTone, type Tone } from '../components/ui';
import { useFinance } from '../lib/api';
import { type CategoryPick, type FlowKpis, MONTHS, MONTHS_SHORT, overview, quarterSnapshot, snapshotTotals } from '../lib/calc';
import { fk, fpct } from '../lib/format';
import { useToday, useYear } from '../lib/year';

export const Route = createFileRoute('/')({ component: OverviewPage });

const Q = ['Q1', 'Q2', 'Q3', 'Q4'];
const pctAxis = (v: number) => fpct(v).replace(',0', '');

/** Left / right halves of the sheet: columns B–M and O–AA. */
function Halves({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="grid gap-4 2xl:grid-cols-[minmax(0,12fr)_minmax(0,13fr)]">
      <div className="min-w-0 space-y-2 overflow-x-auto">{left}</div>
      <div className="min-w-0 space-y-2 overflow-x-auto">{right}</div>
    </div>
  );
}

function ChartRow({ cols, children }: { cols: string; children: ReactNode }) {
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: cols }}>
      {children}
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
  plan: [
    { label: 'plán', value: k.plan },
    { label: 'plán YTD', value: k.planYtd },
    { label: 'YTD', value: k.ytd },
  ],
  ratios: [
    { label: 'QTD/plán QTD', value: k.qtdVsPlanQtd },
    { label: 'YTD/plán', value: k.ytdVsPlan },
    { label: 'YTD/plán YTD', value: k.ytdVsPlanYtd },
  ],
});

const pickCell = (label: string, p: CategoryPick | undefined, fmt: (n: number) => string): Kpi => ({
  label,
  value: p ? `${p.row.category.id} - ${p.row.category.name}` : '—',
  sub: p ? fmt(p.value) : undefined,
});

const signTone = (n: number): Tone => (!Number.isFinite(n) ? 'neutral' : n >= 0 ? 'good' : 'bad');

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

  // helper tab rows 1–5: monthly výdaje / příjmy / ušetřeno (months without data are gaps)
  const monthly = useMemo<SeriesRow[]>(
    () =>
      o.monthly.flatMap((m, i) => {
        const has = m.expenses !== 0 || m.incomes !== 0;
        const x = MONTHS_SHORT[i] ?? m.month;
        return [
          { x, series: 'Výdaje', value: has ? m.expenses : Number.NaN },
          { x, series: 'Příjmy', value: has ? m.incomes : Number.NaN },
          { x, series: 'Ušetřeno', value: has ? m.saved : Number.NaN },
        ];
      }),
    [o],
  );

  // helper tab rows 7–11: the same per quarter
  const quarterly = useMemo<SeriesRow[]>(
    () =>
      Q.flatMap((q, i) => {
        const e = o.expenses.quarters[i] ?? 0;
        const n = o.incomes.quarters[i] ?? 0;
        const has = e !== 0 || n !== 0;
        return [
          { x: q, series: 'Výdaje', value: has ? e : Number.NaN },
          { x: q, series: 'Příjmy', value: has ? n : Number.NaN },
          { x: q, series: 'Ušetřeno', value: has ? n - e : Number.NaN },
        ];
      }),
    [o],
  );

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

  const savedRatioRow = o.monthly.filter((m) => m.expenses !== 0 || m.incomes !== 0);

  return (
    <div className="space-y-5">
      {/* rows 2–14 */}
      <Halves
        left={
          <>
            <KpiStrip cells={flowCells('Výdaje', o.expenses, false)} />
            <ChartRow cols="5fr 3fr 4fr">
              <ChartBox>
                <HBars rows={exp.quarters} label="Výdaje po čtvrtletích" />
              </ChartBox>
              <ChartBox>
                <VBars rows={exp.plan} label="Výdaje plán vs YTD" />
              </ChartBox>
              <ChartBox>
                <VBars rows={exp.ratios} label="Výdaje vůči plánu" format={pctAxis} />
              </ChartBox>
            </ChartRow>
          </>
        }
        right={
          <>
            <KpiStrip
              cells={[
                { label: 'Růst plán', value: fk(g.plan) },
                { label: 'Růst YTD', value: fk(g.ytd) },
                { label: 'Růst YTD %', value: fpct(g.ytdPct) },
                { label: 'Růst AVG M', value: fk(g.avgM) },
                { label: 'Růst AVG Q', value: fk(g.avgQ) },
                ...g.quarters.map((v, i) => ({ label: `Růst ${Q[i]}`, value: fk(v) })),
                { label: 'Růst YTD / Plán', value: fpct(g.ytdVsPlan), tone: ratioTone(g.ytdVsPlan, true) },
                { label: 'Růst YTD - plán', value: fk(g.overPlan), tone: signTone(g.overPlan) },
                { label: 'Růst YTD/Plán YTD', value: fpct(g.ytdVsPlanYtd), tone: ratioTone(g.ytdVsPlanYtd, true) },
                { label: 'Růst Y/Y', value: fpct(g.yoy) },
              ]}
            />
            <ChartRow cols="5fr 3fr">
              <ChartBox>
                <HBars rows={Q.map((q, i) => ({ label: `Růst ${q}`, value: g.quarters[i] ?? 0 }))} label="Růst po čtvrtletích" />
              </ChartBox>
              <ChartBox>
                <VBars
                  rows={[
                    { label: 'Růst plán', value: g.plan },
                    { label: 'Růst YTD', value: g.ytd },
                  ]}
                  label="Růst plán vs YTD"
                />
              </ChartBox>
            </ChartRow>
          </>
        }
      />

      {/* rows 16–28 */}
      <Halves
        left={
          <>
            <KpiStrip cells={flowCells('Příjmy', o.incomes, true)} />
            <ChartRow cols="5fr 3fr 4fr">
              <ChartBox>
                <HBars rows={inc.quarters} label="Příjmy po čtvrtletích" />
              </ChartBox>
              <ChartBox>
                <VBars rows={inc.plan} label="Příjmy plán vs YTD" />
              </ChartBox>
              <ChartBox title="Příjmy vs. Výdaje" legend={['Výdaje', 'Příjmy']}>
                <GroupedBars rows={quarterVs} series={['Výdaje', 'Příjmy']} label="Příjmy vs. výdaje po čtvrtletích" height={132} />
              </ChartBox>
            </ChartRow>
          </>
        }
        right={
          <>
            <KpiStrip
              cells={[
                { label: 'Investice Plán', value: fk(inv.plan) },
                { label: 'Investice YTD', value: fk(inv.ytd) },
                { label: 'Investice AVG M', value: fk(inv.avgM) },
                { label: 'Investice AVG Q', value: fk(inv.avgQ) },
                ...inv.quarters.map((v, i) => ({ label: `Investice ${Q[i]}`, value: fk(v) })),
                { label: 'Investice YTD/Plán', value: fpct(inv.ytdVsPlan) },
                { label: 'Investice YTD/Plán YTD', value: fpct(inv.ytdVsPlanYtd), tone: ratioTone(inv.ytdVsPlanYtd, true) },
                null,
                null,
                null,
              ]}
            />
            <ChartRow cols="5fr 3fr">
              <ChartBox>
                <HBars rows={Q.map((q, i) => ({ label: `Investice ${q}`, value: inv.quarters[i] ?? 0 }))} label="Investice po čtvrtletích" />
              </ChartBox>
              <div />
            </ChartRow>
          </>
        }
      />

      {/* rows 30–56 */}
      <Halves
        left={
          <>
            <KpiStrip
              cols={12}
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
                null,
                null,
              ]}
            />
            <ChartBox legend={['Výdaje', 'Příjmy', 'Ušetřeno']}>
              <Lines rows={monthly} series={['Výdaje', 'Příjmy', 'Ušetřeno']} label="Výdaje, příjmy a úspory po měsících" />
              <div className="mt-1 flex flex-wrap gap-x-3 text-[10px] text-ink-3">
                <span className="font-bold">Poměr ušetřeno:</span>
                {savedRatioRow.map((m) => (
                  <span key={m.month} className={m.savedRatio >= s.goal ? 'text-moss' : 'text-clay'}>
                    {MONTHS_SHORT[MONTHS.indexOf(m.month as (typeof MONTHS)[number])]} {fpct(m.savedRatio)}
                  </span>
                ))}
              </div>
            </ChartBox>
          </>
        }
        right={
          <>
            <KpiStrip
              cols={7}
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
            <ChartBox legend={['Výdaje', 'Příjmy', 'Ušetřeno']}>
              <Lines rows={quarterly} series={['Výdaje', 'Příjmy', 'Ušetřeno']} label="Výdaje, příjmy a úspory po čtvrtletích" />
              <div className="mt-1 flex flex-wrap gap-x-3 text-[10px] text-ink-3">
                <span className="font-bold">Poměr ušetřeno:</span>
                {Q.map((q, i) => {
                  const e = o.expenses.quarters[i] ?? 0;
                  const n = o.incomes.quarters[i] ?? 0;
                  if (!e && !n) return null;
                  const r = 1 - e / n;
                  return (
                    <span key={q} className={r >= s.goal ? 'text-moss' : 'text-clay'}>
                      {q} {fpct(r)}
                    </span>
                  );
                })}
              </div>
            </ChartBox>
          </>
        }
      />

      {/* rows 57+ */}
      <Halves
        left={
          <>
            <div className="max-w-[28rem]">
              <KpiStrip
                cells={[
                  { label: 'Aktiva Celkem', value: fk(o.netWorth.assets) },
                  { label: 'Likvidní Aktiva', value: fk(o.netWorth.liquid) },
                  { label: 'Pasiva Celkem', value: fk(o.netWorth.property) },
                  { label: 'Net Worth', value: fk(o.netWorth.netWorth) },
                ]}
              />
            </div>
            <ChartRow cols="2fr 5fr">
              <ChartBox legend={types.filter((t) => t.value > 0).map((t) => t.type)}>
                <Pie rows={types.map((t): Bar => ({ label: t.type, value: t.value }))} label="Aktiva podle typu" height={190} />
              </ChartBox>
              <ChartBox legend={typeNames}>
                <GroupedBars rows={typeBars} series={typeNames} label="Aktiva podle typu po čtvrtletích" height={200} stacked />
              </ChartBox>
            </ChartRow>
          </>
        }
        right={<div />}
      />
    </div>
  );
}
