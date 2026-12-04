import { useNavigate, useSearch } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, CircleHelp, X } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import type { Transaction } from '../../../shared/types';
import { PlanReality } from '@/components/PlanReality';
import { PageHeader } from '@/components/shell/PageHeader';
import { CategoryIcon } from '@/components/tx/CategoryIcon';
import { TxList } from '@/components/tx/TxList';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useFinance } from '@/lib/api';
import { closedMonths, MONTHS, planVsReality } from '@/lib/calc';
import { fczk, fpct, signed } from '@/lib/format';
import { type Period, type SpendLine, spendingFor, uncategorized } from '@/lib/spending';
import { cn } from '@/lib/utils';
import { useToday, useYear } from '@/lib/year';
import { CategoryList, UNCATEGORIZED } from './CategoryList';
import { MonthBars } from './MonthBars';
import { StackBar } from './StackBar';

type Kind = 'expense' | 'income';

export interface SpendingSearch {
  tab?: 'prehled' | 'plan';
  period?: 'month' | 'year';
  month?: number;
  cat?: string;
}

/** Shared `validateSearch` for /vydaje and /prijmy. */
export const validateSpendingSearch = (s: Record<string, unknown>): SpendingSearch => {
  const m = Number(s.month);
  return {
    tab: s.tab === 'plan' || s.tab === 'prehled' ? s.tab : undefined,
    period: s.period === 'year' || s.period === 'month' ? s.period : undefined,
    month: Number.isInteger(m) && m >= 1 && m <= 12 ? m : undefined,
    cat: typeof s.cat === 'string' && s.cat ? s.cat : undefined,
  };
};

const TITLES: Record<Kind, string> = { expense: 'Výdaje', income: 'Příjmy' };
const PATHS = { expense: '/vydaje', income: '/prijmy' } as const;

const inPeriod = (t: Transaction, period: Period) =>
  period.kind === 'year' || Number(t.date.slice(5, 7)) === period.month;

const findLine = (lines: SpendLine[], id: string): SpendLine | undefined => {
  for (const l of lines) {
    if (l.id === id) return l;
    const c = l.children.find((x) => x.id === id);
    if (c) return c;
  }
  return undefined;
};

export function SpendingView({ kind }: { kind: Kind }) {
  const year = useYear();
  const today = useToday();
  const state = useFinance(year);
  const search = useSearch({ strict: false }) as SpendingSearch;
  const navigate = useNavigate();
  const setSearch = (patch: Partial<SpendingSearch>) =>
    void navigate({ to: PATHS[kind], search: (s) => ({ ...s, ...patch }), replace: true });

  // `?tab=plan` (old links, Rozpočet) jumps straight to the table
  const tableRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (search.tab === 'plan') tableRef.current?.scrollIntoView({ block: 'start' });
  }, [search.tab]);
  const thisYear = today.getFullYear();
  // Open on the latest month that has any data of this kind; a year without data falls back to the calendar.
  const latestWithData = state.transactions.reduce(
    (m, t) => (t.kind === kind ? Math.max(m, Number(t.date.slice(5, 7))) : m),
    0,
  );
  const defaultMonth =
    latestWithData || (year < thisYear ? 12 : year > thisYear ? 1 : today.getMonth() + 1);
  const month = search.month ?? defaultMonth;
  const period = useMemo<Period>(
    () => (search.period === 'year' ? { kind: 'year' } : { kind: 'month', month }),
    [search.period, month],
  );

  const table = useMemo(() => planVsReality(state, kind, today), [state, kind, today]);
  const closed = closedMonths(year, today);
  const spending = useMemo(() => spendingFor(table, period, closed), [table, period, closed]);
  const uncat = useMemo(() => uncategorized(state.transactions, kind, period), [state.transactions, kind, period]);

  const catById = useMemo(() => new Map(state.categories.map((c) => [c.id, c])), [state.categories]);
  const cat = search.cat;
  const picked = useMemo((): Transaction[] => {
    if (!cat) return [];
    if (cat === UNCATEGORIZED) return uncat;
    const direct = cat.endsWith(':direct') ? cat.slice(0, -':direct'.length) : null;
    return state.transactions.filter((t) => {
      if (t.kind !== kind || !inPeriod(t, period) || !t.categoryId) return false;
      if (direct) return t.categoryId === direct;
      return t.categoryId === cat || catById.get(t.categoryId)?.parentId === cat;
    });
  }, [cat, uncat, state.transactions, kind, period, catById]);

  // The month in progress is only partly booked: show its compare neutrally ("zatím …"), and "—" while still empty.
  const inProgress = year === thisYear && period.kind === 'month' && month === closed + 1;
  const compare = inProgress && spending.total === 0 ? Number.NaN : spending.compare;
  const good = !inProgress && (kind === 'expense' ? compare < 0 : compare > 0);
  const bad = !inProgress && (kind === 'expense' ? compare > 0 : compare < 0);
  const heroLabel = period.kind === 'month' ? `${MONTHS[month - 1]} ${year}` : `Rok ${year}`;

  const pickedLine = cat && cat !== UNCATEGORIZED ? findLine(spending.lines, cat) : undefined;
  const pickedName = cat === UNCATEGORIZED ? 'Nezařazeno' : (pickedLine?.name ?? catById.get(cat ?? '')?.name ?? cat);
  const pickedParent = pickedLine?.parentId ?? (cat?.endsWith(':direct') ? cat.slice(0, -':direct'.length) : null);
  const pickedFullName = pickedParent && catById.get(pickedParent) ? `${catById.get(pickedParent)?.name} · ${pickedName}` : pickedName;
  const pickedTotal = picked.reduce((a, t) => a + t.amount, 0);
  const iconId = cat === UNCATEGORIZED ? null : cat?.endsWith(':direct') ? pickedParent : (cat ?? null);

  return (
    <div>
      <PageHeader
        title={TITLES[kind]}
        actions={
          <button
            type="button"
            onClick={() => tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="rounded-full bg-card px-3 py-1.5 text-xs text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground"
          >
            Tabulka po měsících ↓
          </button>
        }
      />

        <>
          <div className="mb-6 flex items-center justify-center gap-2">
            <Tabs
              value={period.kind}
              onValueChange={(v) => setSearch({ period: v === 'year' ? 'year' : undefined, cat: undefined })}
            >
              <TabsList aria-label="Období">
                <TabsTrigger value="month" className="px-4">
                  Měsíc
                </TabsTrigger>
                <TabsTrigger value="year" className="px-4">
                  Rok
                </TabsTrigger>
              </TabsList>
            </Tabs>
            {period.kind === 'month' && (
              <div className="flex items-center gap-1">
                <ArrowButton
                  label="Předchozí měsíc"
                  disabled={month <= 1}
                  onClick={() => setSearch({ month: month - 1, cat: undefined })}
                >
                  <ChevronLeft className="size-4" />
                </ArrowButton>
                <ArrowButton
                  label="Další měsíc"
                  disabled={month >= 12}
                  onClick={() => setSearch({ month: month + 1, cat: undefined })}
                >
                  <ChevronRight className="size-4" />
                </ArrowButton>
              </div>
            )}
          </div>

          <section aria-label="Souhrn" className="mb-6 text-center">
            <p className="text-[13px] text-muted-foreground">{heroLabel}</p>
            <p className="my-1 text-[46px] leading-tight font-bold tracking-[-0.04em] tabular-nums">{fczk(spending.total)}</p>
            <p
              className={cn(
                'text-[13px] tabular-nums',
                Number.isNaN(compare) ? 'text-muted-foreground' : good ? 'text-green' : bad ? 'text-red' : 'text-muted-foreground',
              )}
            >
              {Number.isNaN(compare)
                ? '—'
                : `${inProgress ? 'zatím ' : ''}${signed(fpct(compare), compare)} ${spending.compareLabel}`}
            </p>
          </section>

          <div className="mb-6">
            <StackBar lines={spending.lines} categories={state.categories} kind={kind} />
          </div>

          <div className="mx-auto grid max-w-[900px] gap-3.5 md:grid-cols-2">
            <section aria-labelledby="po-mesicich" className="self-start rounded-[18px] bg-card p-4">
              <h2 id="po-mesicich" className="mb-2 text-xs font-medium text-muted-foreground">
                Po měsících
              </h2>
              <MonthBars
                months={spending.months}
                selected={period.kind === 'month' ? month : null}
                onSelect={(m) => setSearch({ period: undefined, month: m, cat: undefined })}
              />
            </section>
            <section aria-labelledby="kategorie" className="rounded-[18px] bg-card p-4">
              <h2 id="kategorie" className="mb-2 text-xs font-medium text-muted-foreground">
                Kategorie
              </h2>
              {spending.lines.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">Žádné kategorie.</p>
              ) : (
                <CategoryList
                  lines={spending.lines}
                  categories={state.categories}
                  kind={kind}
                  selected={cat}
                  onSelect={(id) => setSearch({ cat: id })}
                  uncategorized={{ count: uncat.length, amount: uncat.reduce((a, t) => a + t.amount, 0) }}
                />
              )}
            </section>
          </div>

          {cat && (
            <section aria-label={`Transakce: ${pickedFullName}`} className="mx-auto mt-8 max-w-[900px]">
              <div className="mb-3 flex items-center gap-3 px-1">
                {iconId ? (
                  <CategoryIcon categoryId={iconId} kind={kind} categories={state.categories} size={30} />
                ) : (
                  <span aria-hidden className="grid size-[30px] place-items-center rounded-[9px] bg-[#8e8e9333] text-muted-foreground">
                    <CircleHelp size={15} />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-base font-semibold">{pickedFullName}</h2>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {heroLabel} · {picked.length} {picked.length >= 1 && picked.length <= 4 ? 'transakce' : 'transakcí'} ·{' '}
                    {fczk(pickedTotal)}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Zavřít výpis"
                  onClick={() => setSearch({ cat: undefined })}
                  className="grid size-8 place-items-center rounded-full text-muted-foreground transition-colors duration-150 ease-out hover:bg-card hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-blue/50 focus-visible:outline-none"
                >
                  <X className="size-4" />
                </button>
              </div>
              <TxList
                transactions={picked}
                categories={state.categories}
                empty={
                  <p className="rounded-[18px] bg-card px-4 py-8 text-center text-sm text-muted-foreground">
                    V tomto období tu nic není.
                  </p>
                }
              />
            </section>
          )}
        </>

      {/* the month table is wider than the page column: let it use the whole window */}
      <section
        ref={tableRef}
        aria-labelledby="pr-table"
        className="relative left-1/2 mt-10 w-[calc(100vw-2rem)] max-w-[1800px] -translate-x-1/2 scroll-mt-16"
      >
        <h2 id="pr-table" className="mb-3 text-lg font-semibold tracking-tight">
          Plán a realita po měsících a čtvrtletích
        </h2>
        <PlanReality kind={kind} title="Plán a realita" />
      </section>
    </div>
  );
}

function ArrowButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-9 place-items-center rounded-full bg-card text-foreground transition-colors duration-150 ease-out hover:bg-raised focus-visible:ring-[3px] focus-visible:ring-blue/50 focus-visible:outline-none disabled:opacity-30 disabled:hover:bg-card"
    >
      {children}
    </button>
  );
}
