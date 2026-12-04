import { Link } from '@tanstack/react-router';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { InlineField } from '@/components/tx/InlineField';
import { useQueryClient } from '@tanstack/react-query';
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import type { Category, CategoryKind, Plan } from '../../shared/types.ts';
import { useCopyPlans, useDeleteCategory, useFinance, useSaveCategory, useSavePlan, useSaveSettings } from '../lib/api';
import { accountMonthly, closedMonths, openForQuarter, planChange, MONTHS, MONTHS_SHORT, type PRRow, planVsReality } from '../lib/calc';
import { fk, fpct, signed } from '../lib/format';
import { applyAccountToggle, applyInitialPlan } from '../lib/optimistic';
import { useToday, useYear } from '../lib/year';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { EditableNumber, Empty, Pct } from './widgets';

const Q = ['Q1', 'Q2', 'Q3', 'Q4'];

function prCell(r: number, higherIsBetter: boolean) {
  if (!Number.isFinite(r)) return '';
  const over = r > 1;
  if (higherIsBetter) return over ? 'text-green' : '';
  return over ? 'text-red' : '';
}

// YTD (real. + p/r) is pinned to the right edge, like the names on the left, so it stays visible
// while the months scroll sideways. Fixed widths let the two columns stack.
const YTD_REAL = 'sticky right-[4.75rem] z-10 w-[4.75rem] min-w-[4.75rem]';
const YTD_PR = 'sticky right-0 z-10 w-[4.75rem] min-w-[4.75rem]';
const YTD_EDGE = 'border-l border-separator shadow-[-8px_0_10px_-8px_rgba(0,0,0,0.7)]';

export function PlanReality({
  kind,
  title,
  revealRow,
  focusQuarter,
}: {
  kind: CategoryKind;
  title: string;
  /** a category a link wants to show: its folded parent opens */
  revealRow?: string;
  /** quarter picked on the page (0-based): opened here if it was folded */
  focusQuarter?: number;
}) {
  const year = useYear();
  const state = useFinance(year);
  const now = useToday();
  const table = useMemo(() => planVsReality(state, kind, now), [state, kind, now]);
  // Months are spelled out only for the current and previous quarter; older (and future) quarters
  // show just their totals. A click on a quarter header opens/closes its months.
  const thisQ = year < now.getFullYear() ? 3 : year > now.getFullYear() ? 0 : Math.floor(now.getMonth() / 3);
  const [openQ, setOpenQ] = useState<Set<number>>(() => new Set([thisQ, thisQ - 1].filter((q) => q >= 0)));
  // a quarter picked above (Výdaje/Příjmy switch): if it's folded here, open it and fold the others
  const [seenFocusQ, setSeenFocusQ] = useState<number | undefined>(undefined);
  if (focusQuarter !== seenFocusQ) {
    setSeenFocusQ(focusQuarter);
    const next = openForQuarter(openQ, focusQuarter);
    if (next !== openQ) setOpenQ(next);
  }
  const isOpen = (qi: number) => openQ.has(qi);
  const toggleQ = (qi: number) =>
    setOpenQ((s) => {
      const n = new Set(s);
      if (n.has(qi)) n.delete(qi);
      else n.add(qi);
      return n;
    });
  // categories: a parent row folds its sub-categories away; remembered per kind
  const storeKey = `pr-collapsed:${kind}`;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(storeKey) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const saveCollapsed = (next: Set<string>) => {
    setCollapsed(next);
    try {
      localStorage.setItem(storeKey, JSON.stringify([...next]));
    } catch {
      // private mode: just don't remember
    }
  };
  const parentIds = table.rows.filter((r) => r.isParent).map((r) => r.category.id);
  const allCollapsed = parentIds.length > 0 && parentIds.every((id) => collapsed.has(id));
  const toggleParent = (id: string) => {
    const n = new Set(collapsed);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    saveCollapsed(n);
  };
  const toggleAllParents = () => saveCollapsed(allCollapsed ? new Set() : new Set(parentIds));
  const revealParent = revealRow ? state.categories.find((c) => c.id === revealRow)?.parentId : undefined;
  const [revealed, setRevealed] = useState<string | undefined>(undefined);
  if (revealParent && revealed !== revealRow && collapsed.has(revealParent)) {
    // adjust state during render (React's recommended pattern) so the row exists before the scroll
    setRevealed(revealRow);
    const n = new Set(collapsed);
    n.delete(revealParent);
    setCollapsed(n);
  }

  const allOpen = Q.every((_, qi) => openQ.has(qi));
  const toggleAll = () => setOpenQ(allOpen ? new Set() : new Set(Q.map((_, qi) => qi)));
  const savePlan = useSavePlan();
  const saveCategory = useSaveCategory();
  const renameCategory = (c: Category, name: string) => saveCategory.mutate({ ...c, name, year });
  const copyPlans = useCopyPlans();
  const higherIsBetter = kind === 'income';
  const isExpense = kind === 'expense';
  const closed = closedMonths(year, now);
  const hasPlans = state.plans.some((p) => state.categories.find((c) => c.id === p.categoryId)?.kind === kind);

  const save = (row: PRRow, patch: Partial<Plan>) => {
    const next = { ...row.plan, ...patch, year };
    // income has one plan value; expense "realistic" defaults to the middle of neg/pos
    if (!isExpense) next.negative = next.positive = next.realistic;
    savePlan.mutate(next);
  };

  const t = table.total;
  const planCols = isExpense ? 4 : 2;
  // expense categories paid from the bills account (per year); their /měs adds up to "Na účet měsíčně"
  const saveSettings = useSaveSettings();
  const qc = useQueryClient();
  const marked = state.settings.accountCategoryIds ?? [];
  // shown at once and built on the latest cache, so quick clicks on several rows all stick
  const toggleAccount = async (id: string) => {
    const key = ['state', year];
    await qc.cancelQueries({ queryKey: key });
    const next = applyAccountToggle(qc.getQueryData<typeof state>(key) ?? state, id);
    qc.setQueryData(key, next);
    saveSettings.mutate({ ...next.settings, year });
  };
  // the year's original plan (one number): saved from the orange dot in Celkem, compared in the headline
  const pc = planChange(t.plan, state.settings.initialExpensePlan);
  const setInitial = async (value: number) => {
    const key = ['state', year];
    await qc.cancelQueries({ queryKey: key });
    const next = applyInitialPlan(qc.getQueryData<typeof state>(key) ?? state, value);
    qc.setQueryData(key, next);
    saveSettings.mutate({ ...next.settings, year });
  };
  const saveInitial = async () => {
    if (pc.initial !== undefined && !confirm(`Přepsat původní plán ${fk(pc.initial)}?`)) return;
    await setInitial(t.plan.realistic);
  };

  return (
    <div>
      {/* title + the four headline numbers on one line, to leave the screen to the table */}
      <div className="mb-2 flex flex-wrap items-center gap-x-5 gap-y-1">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <dl className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
          {(
            [
            ['Plán rok', `${fk(t.plan.realistic)} (${fk(t.monthlyPlan)}/měs)`, ''],
            ['Skutečnost YTD', `${fk(t.ytd)} · ${closed} měs.`, ''],
            [
              'YTD / plán YTD',
              fpct(t.ytdPR),
              Number.isFinite(t.ytdPR) ? ((t.ytdPR > 1) === higherIsBetter ? 'text-green' : 'text-red') : '',
            ],
            ['Zbývá z plánu', fk(t.plan.realistic - t.ytd), ''],
            ...(isExpense ? [['Na účet měsíčně', fk(accountMonthly(table.rows, marked)), '']] : []),
            ...(isExpense && pc.initial !== undefined && pc.change !== undefined
              ? [
                  [
                    'Původní plán',
                    // click to type the original by hand
                    <EditableNumber
                      key="initial"
                      label="Původní plán"
                      value={pc.initial}
                      format={fk}
                      onSave={(n) => void setInitial(n)}
                    />,
                    '',
                  ],
                  ['Změna', signed(fk(pc.change), pc.change), pc.change > 0 ? 'text-red' : pc.change < 0 ? 'text-green' : ''],
                ]
              : []),
            ...(isExpense ? [['Neg. − poz.', fk(pc.spread), '']] : []),
            ] as [string, ReactNode, string][]
          ).map(([label, value, tone]) => (
            <div key={label} className="flex items-baseline gap-1.5">
              <dt>{label}</dt>
              <dd className={`font-medium tabular-nums text-foreground ${tone}`}>{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      {!hasPlans && (
        <div className="mb-6 flex items-center justify-between gap-4 rounded-[14px] bg-card px-4 py-3 text-sm">
          <span>Pro rok {year} zatím není plán. Klikni na číslo v tabulce, nebo převezmi loňský.</span>
          <Button size="sm" onClick={() => copyPlans.mutate({ from: year - 1, to: year })} disabled={copyPlans.isPending}>
            Převzít plán {year - 1}
          </Button>
        </div>
      )}

      {table.rows.length === 0 ? (
        <Empty title="Žádné kategorie">Přidej první kategorii níže, nebo spusť import ze sheetu.</Empty>
      ) : (
        <Card className="gap-0 overflow-x-auto rounded-[18px] border-0 py-1 shadow-none">
          <table aria-label={title} className="w-full border-collapse text-sm">
            <thead className="text-left">
              <tr className="text-muted-foreground">
                <th className="sticky left-0 z-10 bg-card px-2 py-1 font-medium" colSpan={2}>
                  <button
                    type="button"
                    aria-expanded={!allCollapsed}
                    title={allCollapsed ? 'Rozbalit všechny kategorie' : 'Sbalit všechny kategorie'}
                    onClick={toggleAllParents}
                    className="mr-1 inline-grid size-5 place-items-center rounded-full align-middle text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
                  >
                    <ChevronRight className={`size-3.5 transition-transform duration-150 ${allCollapsed ? '' : 'rotate-90'}`} />
                  </button>
                  Kategorie
                  <button
                    type="button"
                    aria-expanded={allOpen}
                    title={allOpen ? 'Skrýt všechny měsíce' : 'Zobrazit všechny měsíce'}
                    onClick={toggleAll}
                    className="ml-2 inline-grid size-5 place-items-center rounded-full bg-raised text-xs leading-none text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {allOpen ? '−' : '+'}
                  </button>
                </th>
                <th className="num px-1.5 py-1 font-medium" colSpan={planCols}>
                  Plán (tis.)
                </th>
                {Q.map((q, qi) => (
                  <th key={q} className="border-l border-separator px-2 py-1 text-center font-medium" colSpan={isOpen(qi) ? 5 : 2}>
                    <button
                      type="button"
                      aria-expanded={isOpen(qi)}
                      title={isOpen(qi) ? 'Skrýt měsíce' : 'Zobrazit měsíce'}
                      onClick={() => toggleQ(qi)}
                      className="rounded-full px-2 transition-colors hover:text-foreground"
                    >
                      {q} {isOpen(qi) ? '−' : '+'}
                    </button>
                  </th>
                ))}
                <th className={`${YTD_EDGE} sticky right-0 z-10 bg-card px-2 py-1 text-center font-medium`} colSpan={2}>
                  YTD
                </th>
              </tr>
              <tr className="text-[11px] font-medium text-muted-foreground">
                <th className="sticky left-0 z-10 bg-card px-2 pb-2" colSpan={2} />
                <th className="num px-1.5 pb-2">real.</th>
                {isExpense && (
                  <>
                    <th className="num px-1.5 pb-2">neg.</th>
                    <th className="num px-1.5 pb-2">poz.</th>
                  </>
                )}
                <th className="num px-1.5 pb-2">/měs</th>
                {Q.map((q, qi) => (
                  <Fragment key={q}>
                    {isOpen(qi) &&
                      MONTHS.slice(qi * 3, qi * 3 + 3).map((m, i) => (
                        <th key={m} className={`num px-1.5 pb-2 ${i === 0 ? 'border-l border-separator' : ''}`}>
                          {MONTHS_SHORT[MONTHS.indexOf(m)]}
                        </th>
                      ))}
                    <th className={`num px-1.5 pb-2 ${!isOpen(qi) ? 'border-l border-separator' : ''}`}>real.</th>
                    <th className="num px-1.5 pb-2">p/r</th>
                  </Fragment>
                ))}
                <th className={`${YTD_EDGE} ${YTD_REAL} bg-card px-1.5 pb-2 text-right`}>real.</th>
                <th className={`${YTD_PR} bg-card px-1.5 pb-2 text-right`}>p/r</th>
              </tr>
            </thead>
            <tbody>
              {[...table.rows.filter((r) => !(r.category.parentId && collapsed.has(r.category.parentId))), t].map((r) => {
                const isTotal = r === t;
                const parentish = r.isParent;
                const rowCls = isTotal
                  ? 'border-t-2 border-separator font-bold'
                  : parentish
                    ? 'group border-t border-separator bg-card-group font-semibold'
                    : 'group border-t border-border hover:bg-card-hover';
                // sticky cells are opaque, so they repeat the row's fill (and its hover) themselves
                const stickyBg = isTotal ? 'bg-card' : parentish ? 'bg-card-group' : 'bg-card group-hover:bg-card-hover';
                const editable = !parentish && !isTotal;
                return (
                  <tr key={r.category.id} id={`pr-row-${r.category.id}`} className={rowCls}>
                    <td className={`sticky left-0 z-10 w-12 px-2 py-1 text-muted-foreground ${stickyBg}`}>
                      {isTotal ? (
                        ''
                      ) : parentish ? (
                        <button
                          type="button"
                          aria-expanded={!collapsed.has(r.category.id)}
                          title={collapsed.has(r.category.id) ? 'Rozbalit podkategorie' : 'Sbalit podkategorie'}
                          onClick={() => toggleParent(r.category.id)}
                          className="-ml-1 inline-flex items-center gap-0.5 rounded px-0.5 text-muted-foreground transition-colors hover:text-foreground"
                        >
                          <ChevronRight
                            className={`size-3.5 transition-transform duration-150 ${collapsed.has(r.category.id) ? '' : 'rotate-90'}`}
                          />
                          {r.category.id}
                        </button>
                      ) : (
                        r.category.id
                      )}
                    </td>
                    <td className={`sticky left-12 z-10 max-w-52 truncate py-1 pr-4 ${stickyBg}`}>
                      {isTotal ? (
                        'Celkem'
                      ) : (
                        // click the name to rename it; the arrow opens its transactions
                        <span className={`flex min-w-0 items-center gap-1 ${parentish ? '' : 'pl-3'}`}>
                          <InlineField
                            value={r.category.name}
                            display={<span className="truncate">{r.category.name}</span>}
                            type="text"
                            label={`Název kategorie ${r.category.id}`}
                            tabbable
                            onCommit={(raw) => {
                              const name = raw.trim();
                              if (!name) return 'Zadej název.';
                              if (name !== r.category.name) renameCategory(r.category, name);
                              return null;
                            }}
                          />
                          <Link
                            to="/transakce"
                            search={{ kind, category: r.category.id }}
                            aria-label={`Transakce: ${r.category.name}`}
                            title="Transakce"
                            className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-blue focus-visible:opacity-100"
                          >
                            <ArrowUpRight className="size-3.5" />
                          </Link>
                        </span>
                      )}
                    </td>
                    <td className="num px-1.5 py-1">
                      {editable ? (
                        <EditableNumber
                          label={`Plán ${r.category.name}`}
                          value={r.plan.realistic}
                          format={fk}
                          onSave={(n) => save(r, { realistic: n })}
                        />
                      ) : isTotal && isExpense ? (
                        <button
                          type="button"
                          aria-pressed={pc.initial !== undefined}
                          aria-label="Uložit jako původní plán"
                          title="Uložit jako původní plán"
                          onClick={() => void saveInitial()}
                          className="inline-flex items-center gap-1.5 rounded px-0.5 tabular-nums transition-colors hover:text-orange focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange"
                        >
                          <span
                            aria-hidden
                            className={`size-1.5 rounded-full border border-orange ${pc.initial !== undefined ? 'bg-orange' : ''}`}
                          />
                          {fk(r.plan.realistic)}
                        </button>
                      ) : (
                        fk(r.plan.realistic)
                      )}
                    </td>
                    {isExpense && (
                      <>
                        <td className="num px-1.5 py-1 text-muted-foreground">
                          {editable ? (
                            <EditableNumber
                              label={`Negativní plán ${r.category.name}`}
                              value={r.plan.negative}
                              format={fk}
                              onSave={(n) => save(r, { negative: n })}
                            />
                          ) : (
                            fk(r.plan.negative)
                          )}
                        </td>
                        <td className="num px-1.5 py-1 text-muted-foreground">
                          {editable ? (
                            <EditableNumber
                              label={`Pozitivní plán ${r.category.name}`}
                              value={r.plan.positive}
                              format={fk}
                              onSave={(n) => save(r, { positive: n })}
                            />
                          ) : (
                            fk(r.plan.positive)
                          )}
                        </td>
                      </>
                    )}
                    <td className="num px-1.5 py-1 text-muted-foreground">
                      {isExpense && editable ? (
                        <button
                          type="button"
                          aria-pressed={marked.includes(r.category.id)}
                          aria-label={`Na účet: ${r.category.name}`}
                          title={marked.includes(r.category.id) ? 'Platí se z účtu' : 'Neplatí se z účtu'}
                          onClick={() => void toggleAccount(r.category.id)}
                          className={`inline-flex items-center gap-1.5 rounded px-0.5 tabular-nums transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue ${marked.includes(r.category.id) ? 'text-blue' : ''}`}
                        >
                          <span
                            aria-hidden
                            className={`size-1.5 rounded-full border ${marked.includes(r.category.id) ? 'border-blue bg-blue' : 'border-current opacity-0 group-hover:opacity-60'}`}
                          />
                          {fk(r.monthlyPlan)}
                        </button>
                      ) : (
                        fk(r.monthlyPlan)
                      )}
                    </td>
                    {Q.map((q, qi) => (
                      <Fragment key={q}>
                        {isOpen(qi) &&
                          r.months.slice(qi * 3, qi * 3 + 3).map((m, i) => (
                            <td
                              key={MONTHS[qi * 3 + i]}
                              className={`num px-1.5 py-1 ${i === 0 ? 'border-l border-separator' : ''} ${m === 0 ? 'text-muted-foreground/50' : 'text-muted-foreground'}`}
                            >
                              {m === 0 ? (
                                fk(m)
                              ) : (
                                // a month cell opens its transactions (category + month; Celkem = all of the kind)
                                <Link
                                  to="/transakce"
                                  search={(prev) => ({
                                    year: (prev as { year?: number }).year,
                                    kind,
                                    category: isTotal ? undefined : r.category.id,
                                    month: qi * 3 + i + 1,
                                  })}
                                  title={`Transakce: ${isTotal ? 'vše' : r.category.name} · ${MONTHS[qi * 3 + i]}`}
                                  className="rounded px-0.5 underline-offset-2 hover:bg-raised hover:text-foreground hover:underline"
                                >
                                  {fk(m)}
                                </Link>
                              )}
                            </td>
                          ))}
                        <td className={`num px-1.5 py-1 ${!isOpen(qi) ? 'border-l border-separator' : ''} ${r.quarters[qi] === 0 ? 'text-muted-foreground/50' : ''}`}>
                          {fk(r.quarters[qi])}
                        </td>
                        <td className={`num px-1.5 py-1 ${prCell(r.quarterPR[qi] ?? Number.NaN, higherIsBetter)}`}>
                          {fpct(r.quarterPR[qi] ?? Number.NaN)}
                        </td>
                      </Fragment>
                    ))}
                    <td className={`num ${YTD_EDGE} ${YTD_REAL} px-1.5 py-1 ${stickyBg}`}>{fk(r.ytd)}</td>
                    <td className={`num ${YTD_PR} px-1.5 py-1 ${stickyBg} ${prCell(r.ytdPR, higherIsBetter)}`}>
                      <Pct value={r.ytdPR} higherIsBetter={higherIsBetter} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Čísla v tisících Kč. Plán uprav kliknutím na číslo. p/r = skutečnost / plán za období. Klik na název kategorii přejmenuje, šipka vedle ukáže transakce.
      </p>

      <CategoryEditor kind={kind} categories={state.categories} />
    </div>
  );
}

function CategoryEditor({ kind, categories }: { kind: CategoryKind; categories: Category[] }) {
  const year = useYear();
  const save = useSaveCategory();
  const del = useDeleteCategory();
  const mine = categories.filter((c) => c.kind === kind);
  const parents = mine.filter((c) => c.parentId === null);
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const err = save.error ?? del.error;

  return (
    <details className="mt-6 group">
      <summary className="cursor-pointer text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground">
        Upravit kategorie
      </summary>
      <div className="mt-3 grid gap-4 rounded-[18px] bg-card p-4 lg:grid-cols-2">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!id.trim() || !name.trim()) return;
            save.mutate(
              {
                year,
                id: id.trim(),
                kind,
                parentId: parentId || null,
                name: name.trim(),
                sort: Math.max(0, ...mine.map((c) => c.sort)) + 1,
              },
              {
                onSuccess: () => {
                  setId('');
                  setName('');
                },
              },
            );
          }}
        >
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            ID
            <Input className="w-24" value={id} onChange={(e) => setId(e.target.value)} placeholder={kind === 'income' ? 'INC_9' : 'G10'} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Název
            <Input className="w-56" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {kind === 'expense' && (
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Nadřazená
              <NativeSelect className="w-auto" value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">— hlavní —</option>
                {parents.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id} · {p.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
          )}
          <Button type="submit" disabled={save.isPending}>
            Přidat / přejmenovat
          </Button>
          <p className="w-full text-xs text-muted-foreground">Stejné ID = přejmenování existující kategorie.</p>
        </form>
        <ul className="max-h-72 overflow-auto text-sm">
          {mine.map((c) => (
            <li key={c.id} className="flex items-center gap-3 border-b border-separator/60 py-1.5 last:border-0">
              <span className="w-14 text-muted-foreground">{c.id}</span>
              <span className={`flex-1 ${c.parentId ? 'pl-3' : 'font-semibold'}`}>{c.name}</span>
              <button
                type="button"
                className="text-xs text-muted-foreground transition-colors duration-150 hover:text-red"
                onClick={() => {
                  if (confirm(`Smazat kategorii ${c.id} · ${c.name}?`)) del.mutate({ year, id: c.id });
                }}
              >
                smazat
              </button>
            </li>
          ))}
        </ul>
      </div>
      {err && <p className="mt-3 text-sm text-red">{err.message}</p>}
    </details>
  );
}
