import { createFileRoute, Link } from '@tanstack/react-router';
import { ChevronRight, Plus, Trash2 } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import type { AllocationItem, Settings } from '../../shared/types.ts';
import { InlineField } from '@/components/tx/InlineField';
import { PageHeader } from '@/components/shell/PageHeader';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { EditableNumber, Panel, Tile } from '../components/widgets';
import { useDeleteCategory, useFinance, useSaveCategory, useSavePlan, useSaveSettings } from '../lib/api';
import { allocationItems, budget, planVsReality } from '../lib/calc';
import { fk, fk0, fpct, signed } from '../lib/format';
import { useToday, useYear } from '../lib/year';

export const Route = createFileRoute('/rozpocet')({ component: BudgetPage });

/** One line of a budget card: label (+ hint) on the left, the number and an optional side note right-aligned. */
function Row({
  label,
  value,
  extra,
  hint,
  simple,
}: {
  label: ReactNode;
  value: ReactNode;
  extra?: ReactNode;
  hint?: ReactNode;
  /** card without a side-note column */
  simple?: boolean;
}) {
  return (
    <div
      className={cn(
        'grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-separator/60 py-2 text-sm last:border-0',
        !simple && 'sm:grid-cols-[minmax(0,1fr)_7.5rem_9rem]',
      )}
    >
      <div className="min-w-0">
        <div>{label}</div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      </div>
      <div className="num font-medium">{value}</div>
      {!simple && <div className="num col-span-2 text-xs text-muted-foreground sm:col-span-1">{extra}</div>}
    </div>
  );
}

function AddButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="my-1.5 inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
    >
      <Plus className="size-3.5" /> {children}
    </button>
  );
}

const pctEdit = (value: number, onSave: (n: number) => void, label: string) => (
  <EditableNumber
    label={label}
    value={value * 100}
    format={(n) => `${n.toFixed(1).replace('.', ',')} %`}
    onSave={(n) => onSave(n / 100)}
    className="text-foreground"
  />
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

  const savePlan = useSavePlan();
  const set = (patch: Partial<Settings>) => saveSettings.mutate({ ...s, ...patch, year });
  const toggleDisposable = (id: string) =>
    set({
      disposableIncomeIds: s.disposableIncomeIds.includes(id)
        ? s.disposableIncomeIds.filter((x) => x !== id)
        : [...s.disposableIncomeIds, id],
    });
  /** monthly plan in thousands → the year's plan (income has one value for all three scenarios) */
  const setIncomeMonthly = (categoryId: string, monthly: number) => {
    const y = monthly * 12;
    savePlan.mutate({ year, categoryId, realistic: y, negative: y, positive: y });
  };
  const landOptions = state.categories.filter((c) => c.kind === 'expense' && c.parentId === null);
  // monthly split: always saved as the full editable list
  const items = allocationItems(s);
  const allocSum = items.reduce((a, x) => a + x.pct, 0);
  const setItems = (next: AllocationItem[]) => set({ allocations: next });
  const patchItem = (id: string, patch: Partial<AllocationItem>) =>
    setItems(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  const addItem = () => {
    let n = items.length + 1;
    while (items.some((i) => i.id === `a${n}`)) n++;
    setItems([...items, { id: `a${n}`, label: 'Nová položka', pct: 0, invest: true }]);
  };
  const removeItem = (id: string) => setItems(items.filter((i) => i.id !== id));

  // income categories of this year: add / rename / delete (delete only without transactions this year)
  const saveCategory = useSaveCategory();
  const deleteCategory = useDeleteCategory();
  const incomeCats = state.categories.filter((c) => c.kind === 'income');
  const usedIncome = new Set(state.transactions.filter((t) => t.kind === 'income').map((t) => t.categoryId));
  const renameIncome = (id: string, name: string) => {
    const c = incomeCats.find((x) => x.id === id);
    if (c) saveCategory.mutate({ ...c, name, year });
  };
  const addIncome = () => {
    const n = Math.max(0, ...incomeCats.map((c) => Number(c.id.replace(/^INC_/, '')) || 0)) + 1;
    saveCategory.mutate({
      year,
      id: `INC_${n}`,
      kind: 'income',
      parentId: null,
      name: 'Nový příjem',
      sort: Math.max(0, ...incomeCats.map((c) => c.sort)) + 1,
    });
  };

  return (
    <div>
      <PageHeader title="Rozpočet" />

      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Tile label="Příjmy / měsíc" value={fk(b.totalIncomeM)} sub={`disponibilní ${fk(b.disposableIncomeM)}`} />
        <Tile label="Výdaje / měsíc" value={fk(b.totalExpenseM)} sub={`bez pozemku ${fk(b.expenseNoLandM)}`} />
        <Tile
          // first without the land's costs (what the save goal counts), then with them
          label="Ušetřím / měsíc · bez pozemku"
          value={
            <>
              {fk(b.totalIncomeM - b.expenseNoLandM)}{' '}
              <span className="text-sm font-medium">{fpct(b.savePctNoLand)}</span>
            </>
          }
          sub={`s pozemkem ${fk(b.avgSavedM)} · ${fpct(b.avgSavedPct)}`}
        />
        <Tile label="Volné na investice" value={fk(b.freeMonthly)} sub="disponibilní − výdaje" />
      </div>

      <div className="grid items-stretch gap-2.5 lg:grid-cols-2">
        <Panel title="Cíle" aside="klikni na podtržené číslo pro změnu">
          <Row label="Cíl růst majetku za rok" value={pctEdit(s.growthGoalYear, (n) => set({ growthGoalYear: n }), 'Cíl růst')} extra={`čtvrtletně ${fpct(b.growthGoalQ)}`} />
          <Row
            label="Cíl ušetřit měsíčně (bez pozemku)"
            value={pctEdit(s.saveGoal, (n) => set({ saveGoal: n }), 'Cíl ušetřit')}
            extra={`teď ${fpct(b.savePctNoLand)}`}
          />
          <Row
            label="Kategorie pozemku"
            hint="nepočítá se do cíle ušetřit"
            value={
              <select
                aria-label="Kategorie pozemku"
                className="-mr-1 cursor-pointer rounded-md bg-transparent px-1 py-0.5 text-right text-sm outline-none hover:bg-raised focus-visible:ring-2 focus-visible:ring-blue [color-scheme:dark]"
                value={s.landCategoryId}
                onChange={(e) => set({ landCategoryId: e.target.value })}
              >
                <option value="">— žádná —</option>
                {landOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.id} · {c.name}
                  </option>
                ))}
              </select>
            }
            extra={`${fk(b.landM)} / měsíc`}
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
        </Panel>

        <Panel title={`Rok ${year}`}>
          <Row simple label="Roční příjmy (plán)" value={fk0(b.yearlyIncome)} />
          <Row simple label="Roční výdaje (plán)" value={fk0(b.yearlyExpenses)} />
          <Row simple label="Ušetřeno ročně" value={fk0(b.savedYearly)} />
          <Row simple label="Cíl růstu majetku za rok" hint="majetek na začátku roku × cíl" value={fk0(b.yearlyGrowthGoal)} />
          <Row simple label="Chybí ušetřit do cíle" value={fk0(b.missingToGoal)} />
          <Row simple label="Optimální výdaje pro cíl" value={fk0(b.optimalExpenses)} />
          <Row simple label="Realistický růst se zhodnocením" hint="úspory × 1,02 + 10 % z aktiv" value={fk0(b.realisticGrowth)} />
          <Row
            simple
            label="Nad / pod cílem, když investice vyjdou"
            value={<span className={b.goalGapWithReturns >= 0 ? 'text-green' : 'text-red'}>{signed(fk0(b.goalGapWithReturns), b.goalGapWithReturns)}</span>}
          />
        </Panel>

        <Panel title="Příjmy měsíčně" aside="plán / 12 · klikni na číslo nebo „disp.“">
          {b.incomeMonthly.map((x) => {
            const on = s.disposableIncomeIds.includes(x.category.id);
            return (
              <Row
                simple
                key={x.category.id}
                label={
                  <span className="flex min-w-0 items-center gap-2">
                    <InlineField
                      value={x.category.name}
                      display={<span className="truncate">{x.category.name}</span>}
                      type="text"
                      label="Název příjmu"
                      tabbable
                      onCommit={(raw) => {
                        const name = raw.trim();
                        if (!name) return 'Zadej název.';
                        if (name !== x.category.name) renameIncome(x.category.id, name);
                        return null;
                      }}
                    />
                    <button
                      type="button"
                      aria-pressed={on}
                      title={on ? 'Počítá se do disponibilních příjmů' : 'Nepočítá se do disponibilních příjmů'}
                      onClick={() => toggleDisposable(x.category.id)}
                      className={cn(
                        'ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-medium transition-colors',
                        on ? 'bg-blue/15 text-blue' : 'bg-raised text-muted-foreground hover:text-foreground',
                      )}
                    >
                      disp.
                    </button>
                    {!usedIncome.has(x.category.id) && (
                      <button
                        type="button"
                        aria-label={`Smazat ${x.category.name}`}
                        title="Smazat příjem (jen bez transakcí v tomto roce)"
                        onClick={() => {
                          if (confirm(`Smazat příjem „${x.category.name}“ pro rok ${year}?`))
                            deleteCategory.mutate({ year, id: x.category.id });
                        }}
                        className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-raised hover:text-red"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </span>
                }
                value={
                  <EditableNumber
                    label={`${x.category.name} měsíčně`}
                    value={x.value}
                    format={fk}
                    onSave={(n) => setIncomeMonthly(x.category.id, n)}
                    className="text-foreground"
                  />
                }
              />
            );
          })}
          <AddButton onClick={addIncome}>Přidat příjem</AddButton>
          <Row simple label={<span className="font-semibold">Celkem</span>} value={fk(b.totalIncomeM)} />
        </Panel>

        <Panel title="Výdaje měsíčně" aside="plán / 12 · upravit v plánu výdajů">
          {b.expenseMonthly.map((x) => (
            <Row
              simple
              key={x.category.id}
              label={
                <Link
                  to="/vydaje"
                  search={(prev) => ({ ...prev, tab: 'plan', row: x.category.id })}
                  className="group inline-flex items-center gap-1 hover:text-blue"
                >
                  <span className="mr-1 text-muted-foreground">{x.category.id}</span>
                  {x.category.name}
                  <ChevronRight className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </Link>
              }
              value={fk(x.value)}
            />
          ))}
          <Row simple label={<span className="font-semibold">Celkem</span>} value={fk(b.totalExpenseM)} />
        </Panel>
        <Panel title="Měsíční rozdělení" aside={allocSum !== 1 ? <span className="text-red">součet {fpct(allocSum)}</span> : `z volných zdrojů ${fk(b.freeMonthly)}`}>
          {b.allocation.map((a) => (
            <Row
              key={a.id}
              label={
                <span className="flex min-w-0 items-center gap-2">
                  <InlineField
                    value={a.label}
                    display={<span className="truncate">{a.label}</span>}
                    type="text"
                    label="Název položky"
                    tabbable
                    onCommit={(raw) => {
                      const name = raw.trim();
                      if (!name) return 'Zadej název.';
                      if (name !== a.label) patchItem(a.id, { label: name });
                      return null;
                    }}
                  />
                  <button
                    type="button"
                    aria-pressed={a.invest}
                    title={a.invest ? 'Investice: počítá se do investičního plánu' : 'Zůstává v cash: nepočítá se do investičního plánu'}
                    onClick={() => patchItem(a.id, { invest: !a.invest })}
                    className={cn(
                      'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium transition-colors',
                      a.invest ? 'bg-blue/15 text-blue' : 'bg-raised text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {a.invest ? 'investice' : 'cash'}
                  </button>
                </span>
              }
              value={fk(a.value)}
              extra={
                <span className="inline-flex items-center gap-2">
                  {pctEdit(a.pct, (n) => patchItem(a.id, { pct: n }), a.label)}
                  <button
                    type="button"
                    aria-label={`Smazat ${a.label}`}
                    title="Smazat položku"
                    onClick={() => removeItem(a.id)}
                    className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-raised hover:text-red"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </span>
              }
            />
          ))}
          <AddButton onClick={addItem}>Přidat položku</AddButton>
          <Row label="Investiční plán za rok" hint="položky „investice“ × 12" value={fk(b.investPlan)} />
        </Panel>

        <Panel title="Důchod a rezervy">
          <Row
            label="Cíl v investicích"
            value={<EditableNumber label="Cíl do důchodu" value={s.retirementTarget} format={fk0} onSave={(n) => set({ retirementTarget: n })} />}
            extra={`4 % = ${fk0(b.retirementWithdrawal)} / rok`}
          />
          <Row label="Potřeba podle výdajů (25×)" value={fk0(b.retirementNeedByExpenses)} />
          <Row label="Aktuálně aktiva" value={fk0(b.currentAssets)} />
          <Row label="Zbývá" value={fk0(b.toRetirement)} />
          <Row label="Odhad let do cíle" hint="při plnění cíle růstu" value={Number.isFinite(b.yearsToRetirement) ? b.yearsToRetirement.toFixed(1).replace('.', ',') : '—'} />
          <Row
            label="Potřebná rezerva na účtě"
            value={fk(b.reserve)}
            extra={<EditableNumber label="Měsíců rezervy" value={s.reserveMonths} format={(n) => `${n} měs.`} onSave={(n) => set({ reserveMonths: n })} className="text-foreground" />}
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
              <span className="mt-1 inline-flex items-center gap-2">
                datum
                <Input
                  type="date"
                  aria-label="Datum"
                  className="h-7 w-auto px-2 text-xs md:text-xs [color-scheme:dark]"
                  defaultValue={s.quitDate}
                  onBlur={(e) => e.target.value && e.target.value !== s.quitDate && set({ quitDate: e.target.value })}
                />
              </span>
            }
            value={`${b.quitIn.years} r ${b.quitIn.months} m`}
            extra={`${b.quitIn.days} dní`}
          />
        </Panel>

      </div>
      <p className="mt-3 px-1 text-[11px] text-muted-foreground">Čísla v tisících Kč.</p>
    </div>
  );
}
