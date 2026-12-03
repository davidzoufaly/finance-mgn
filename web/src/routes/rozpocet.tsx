import { createFileRoute } from '@tanstack/react-router';
import { type ReactNode, useMemo } from 'react';
import type { Settings } from '../../shared/types.ts';
import { EditableNumber, PageHeader, SectionTitle, Stat } from '../components/ui';
import { useFinance, useSaveSettings } from '../lib/api';
import { budget, planVsReality } from '../lib/calc';
import { fk, fk0, fpct, signed } from '../lib/format';
import { useToday, useYear } from '../lib/year';

export const Route = createFileRoute('/rozpocet')({ component: BudgetPage });

function Row({ label, value, extra, hint }: { label: ReactNode; value: ReactNode; extra?: ReactNode; hint?: ReactNode }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-baseline gap-x-6 border-b border-rule/60 py-1 text-sm sm:grid-cols-[1fr_7rem_9rem]">
      <div>
        <div>{label}</div>
        {hint && <div className="text-[10px] text-ink-3">{hint}</div>}
      </div>
      <div className="num font-medium">{value}</div>
      <div className="num col-span-2 text-[10px] text-ink-3 sm:col-span-1">{extra}</div>
    </div>
  );
}

const pctEdit = (value: number, onSave: (n: number) => void, label: string) => (
  <EditableNumber label={label} value={value * 100} step={0.5} format={(n) => `${n.toFixed(1).replace('.', ',')} %`} onSave={(n) => onSave(n / 100)} />
);

function BudgetPage() {
  const year = useYear();
  const state = useFinance(year);
  const saveSettings = useSaveSettings();
  const s = state.settings;
  const now = useToday();
  const b = useMemo(() => {
    const exp = planVsReality(state, 'expense', now);
    const inc = planVsReality(state, 'income', now);
    return budget(exp, inc, state.snapshots, year, s, now);
  }, [state, year, s, now]);

  const set = (patch: Partial<Settings>) => saveSettings.mutate({ ...s, ...patch });
  const allocSum = Object.values(s.allocation).reduce((a, x) => a + x, 0);

  return (
    <div>
      <PageHeader title="Rozpočet" />

      <div className="mb-4 grid grid-cols-2 gap-6 sm:grid-cols-4">
        <Stat label="Příjmy / měsíc" value={fk(b.totalIncomeM)} sub={`disponibilní ${fk(b.disposableIncomeM)}`} big />
        <Stat label="Výdaje / měsíc" value={fk(b.totalExpenseM)} sub={`bez pozemku ${fk(b.expenseNoLandM)}`} big />
        <Stat label="Ušetřím / měsíc" value={fk(b.avgSavedM)} sub={fpct(b.avgSavedPct)} tone="good" big />
        <Stat label="Volné na investice" value={fk(b.freeMonthly)} sub="disponibilní − výdaje" big />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)]">
        <div>
          <section>
            <SectionTitle aside="plán / 12">Příjmy měsíčně</SectionTitle>
            {b.incomeMonthly.map((x) => (
              <Row
                key={x.category.id}
                label={
                  <>
                    {x.category.name}
                    {s.disposableIncomeIds.includes(x.category.id) && <span className="eyebrow ml-2 text-moss">disp.</span>}
                  </>
                }
                value={fk(x.value)}
              />
            ))}
          </section>
        </div>
        <div>
          <section>
            <SectionTitle aside="plán / 12">Výdaje měsíčně</SectionTitle>
            {b.expenseMonthly.map((x) => (
              <Row key={x.category.id} label={`${x.category.id} · ${x.category.name}`} value={fk(x.value)} />
            ))}
          </section>
        </div>

        <div className="grid content-start gap-4 xl:grid-cols-2">
          <section>
            <SectionTitle aside="klikni na podtržené číslo pro změnu">Cíle</SectionTitle>
            <Row label="Cíl růst majetku za rok" value={pctEdit(s.growthGoalYear, (n) => set({ growthGoalYear: n }), 'Cíl růst')} extra={`čtvrtletně ${fpct(b.growthGoalQ)}`} />
            <Row
              label="Cíl ušetřit měsíčně (bez pozemku)"
              value={pctEdit(s.saveGoal, (n) => set({ saveGoal: n }), 'Cíl ušetřit')}
              extra={`teď ${fpct(b.savePctNoLand)}`}
            />
            <Row label="Cíl šetření s výdaji na pozemek" value={fpct(b.saveGoalWithLand)} />
            <Row
              label="O kolik snížit výdaje / měsíc"
              hint="aby se splnil cíl ušetřit"
              value={fk(b.cutExpensesBy)}
              extra={`${fpct(b.cutExpensesPct)} · ${fk0(b.cutExpensesBy * 12)} / rok`}
            />
            <Row label="O kolik víc příjmů / měsíc" hint="alternativa ke snížení výdajů" value={fk(b.moreIncomeNeeded)} extra={`${fpct(b.moreIncomePct)} · ${fk0(b.moreIncomeNeeded * 12)} / rok`} />
            <Row label="Optimální roční rozpočet" value={fk(b.optimalYearBudget)} extra={`${signed(fk(b.optimalVsPlan), b.optimalVsPlan)} vs plán`} />
          </section>

          <section>
            <SectionTitle>Rok {year}</SectionTitle>
            <Row label="Roční příjmy (plán)" value={fk0(b.yearlyIncome)} />
            <Row label="Roční výdaje (plán)" value={fk0(b.yearlyExpenses)} />
            <Row label="Ušetřeno ročně" value={fk0(b.savedYearly)} />
            <Row label="Cíl růstu majetku za rok" hint="majetek na začátku roku × cíl" value={fk0(b.yearlyGrowthGoal)} />
            <Row label="Chybí ušetřit do cíle" value={fk0(b.missingToGoal)} />
            <Row label="Optimální výdaje pro cíl" value={fk0(b.optimalExpenses)} />
            <Row label="Realistický růst se zhodnocením" hint="úspory × 1,02 + 10 % z aktiv" value={fk0(b.realisticGrowth)} />
            <Row
              label="Nad / pod cílem, když investice vyjdou"
              value={<span className={b.goalGapWithReturns >= 0 ? 'text-moss' : 'text-clay'}>{signed(fk0(b.goalGapWithReturns), b.goalGapWithReturns)}</span>}
            />
          </section>

          <section>
            <SectionTitle aside={allocSum !== 1 ? <span className="text-clay">součet {fpct(allocSum)}</span> : 'z volných zdrojů'}>Měsíční rozdělení</SectionTitle>
            {b.allocation.map((a) => (
              <Row
                key={a.key}
                label={a.label}
                value={fk(a.value)}
                extra={pctEdit(a.pct, (n) => set({ allocation: { ...s.allocation, [a.key]: n } }), a.label)}
              />
            ))}
            <Row label="Investiční plán za rok" hint="vše kromě cash × 12" value={fk(b.investPlan)} />
          </section>

          <section>
            <SectionTitle>Důchod a rezervy</SectionTitle>
            <Row
              label="Cíl v investicích"
              value={<EditableNumber label="Cíl do důchodu" value={s.retirementTarget} step={500} format={fk0} onSave={(n) => set({ retirementTarget: n })} />}
              extra={`4 % = ${fk0(b.retirementWithdrawal)} / rok`}
            />
            <Row label="Potřeba podle výdajů (25×)" value={fk0(b.retirementNeedByExpenses)} />
            <Row label="Aktuálně aktiva" value={fk0(b.currentAssets)} />
            <Row label="Zbývá" value={fk0(b.toRetirement)} />
            <Row label="Odhad let do cíle" hint="při plnění cíle růstu" value={Number.isFinite(b.yearsToRetirement) ? b.yearsToRetirement.toFixed(1).replace('.', ',') : '—'} />
            <Row
              label="Potřebná rezerva na účtě"
              value={fk(b.reserve)}
              extra={
                <EditableNumber label="Měsíců rezervy" value={s.reserveMonths} step={1} format={(n) => `${n} měs.`} onSave={(n) => set({ reserveMonths: n })} />
              }
            />
            {b.assetTargets.map((t) => (
              <Row
                key={t.key}
                label={t.label}
                value={fk(t.value)}
                extra={pctEdit(t.pct, (n) => set({ assetTargets: { ...s.assetTargets, [t.key]: n } }), t.label)}
              />
            ))}
            <Row
              label="Hodit ručník do ringu"
              hint={
                <>
                  datum{' '}
                  <input
                    type="date"
                    aria-label="Datum"
                    className="field ml-1 py-0 text-xs"
                    defaultValue={s.quitDate}
                    onBlur={(e) => e.target.value && e.target.value !== s.quitDate && set({ quitDate: e.target.value })}
                  />
                </>
              }
              value={`${b.quitIn.years} r ${b.quitIn.months} m`}
              extra={`${b.quitIn.days} dní`}
            />
          </section>
          {saveSettings.error && <p className="text-sm text-clay">{saveSettings.error.message}</p>}
        </div>
      </div>
    </div>
  );
}
