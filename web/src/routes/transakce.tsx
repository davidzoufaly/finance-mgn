import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { TransactionKind } from '../../shared/types.ts';
import { PageHeader } from '@/components/shell/PageHeader';
import { CategoryIcon } from '@/components/tx/CategoryIcon';
import { CategoryPicker } from '@/components/tx/CategoryPicker';
import { YearHeatmap } from '@/components/tx/YearHeatmap';
import { TxList } from '@/components/tx/TxList';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { useFinance } from '../lib/api';
import { MONTHS } from '../lib/calc';
import { fczk } from '../lib/format';
import { useToday, useYear } from '../lib/year';

const pad = (n: number) => String(n).padStart(2, '0');

type KindFilter = TransactionKind | 'all';

interface TxSearch {
  kind?: KindFilter;
  category?: string;
  month?: number;
  q?: string;
}

export const Route = createFileRoute('/transakce')({
  validateSearch: (s: Record<string, unknown>): TxSearch => ({
    kind: ['expense', 'income', 'investment', 'all'].includes(String(s.kind)) ? (s.kind as KindFilter) : undefined,
    category: typeof s.category === 'string' && s.category ? s.category : undefined,
    month: Number.isInteger(Number(s.month)) && Number(s.month) >= 1 && Number(s.month) <= 12 ? Number(s.month) : undefined,
    q: typeof s.q === 'string' && s.q ? s.q : undefined,
  }),
  component: TransactionsPage,
});


const KIND_LABELS: Record<KindFilter, string> = { all: 'Vše', expense: 'Výdaje', income: 'Příjmy', investment: 'Investice' };


function TransactionsPage() {
  const year = useYear();
  const state = useFinance(year);
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const now = useToday();
  const [q, setQ] = useState(search.q ?? '');
  // a day picked in the heatmap: the list scrolls to it and it glows briefly
  const [reveal, setReveal] = useState<{ date: string; seq: number }>();

  const kind = search.kind ?? 'all';
  const setSearch = (patch: Partial<TxSearch>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true });

  const catById = useMemo(() => new Map(state.categories.map((c) => [c.id, c])), [state.categories]);

  const rows = useMemo(() => {
    const needle = search.q?.toLowerCase();
    return state.transactions.filter((t) => {
      if (kind !== 'all' && t.kind !== kind) return false;
      if (search.category) {
        const c = t.categoryId ? catById.get(t.categoryId) : undefined;
        if (t.categoryId !== search.category && c?.parentId !== search.category) return false;
      }
      if (search.month && Number(t.date.slice(5, 7)) !== search.month) return false;
      if (needle && !`${t.description} ${t.note} ${t.bank} ${t.amount}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [state.transactions, kind, search.category, search.month, search.q, catById]);

  // sums per kind; "ušetřeno" = příjmy − výdaje (investing moves money, it isn't spending), like Přehled
  const sumOf = (k: TransactionKind) => rows.reduce((a, t) => a + (t.kind === k ? t.amount : 0), 0);
  const income = sumOf('income');
  const spent = sumOf('expense');
  const invested = sumOf('investment');
  const saved = income - spent;

  // heatmap: same category/search filter, but the whole year and its own kind (follows the kind filter)
  // the kind filter at the top decides: one colour, or both split (Vše)
  const heatKind = kind === 'all' ? 'both' : kind;
  const heatRows = useMemo(() => {
    const needle = search.q?.toLowerCase();
    return state.transactions.filter((t) => {
      if (search.category) {
        const c = t.categoryId ? catById.get(t.categoryId) : undefined;
        if (t.categoryId !== search.category && c?.parentId !== search.category) return false;
      }
      if (needle && !`${t.description} ${t.note} ${t.bank} ${t.amount}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [state.transactions, search.category, search.q, catById]);
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const pickedCategory = search.category ? catById.get(search.category) : undefined;
  const defaultKind: TransactionKind = kind === 'all' ? (pickedCategory?.kind ?? 'expense') : kind;
  const defaults = {
    kind: defaultKind,
    // Never pre-fill a category of another kind (e.g. stale URL).
    categoryId: pickedCategory && pickedCategory.kind === defaultKind ? pickedCategory.id : null,
    date: year === now.getFullYear() ? today : `${year}-12-31`,
  };
  const filtered = Boolean(search.category || search.month || search.q || kind !== 'all');

  const emptyState = (
    <div className="rounded-[18px] bg-card px-6 py-10 text-center">
      <p className="text-base font-medium">Nic tu není</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {filtered ? 'Zkus změnit nebo zrušit filtry.' : 'Přidej první transakci v poli výše.'}
      </p>
    </div>
  );

  return (
    <div>
      <PageHeader title="Transakce" />
      <p className="-mt-4 mb-5 text-sm text-muted-foreground tabular-nums">
        {rows.length} {rows.length >= 1 && rows.length <= 4 ? 'transakce' : 'transakcí'}
        {(kind === 'all' || kind === 'income') && (
          <>
            {' · '}příjmy <span className="font-medium text-foreground">+{fczk(income)}</span>
          </>
        )}
        {(kind === 'all' || kind === 'expense') && (
          <>
            {' · '}výdaje <span className="font-medium text-foreground">−{fczk(spent)}</span>
          </>
        )}
        {kind === 'all' && (
          <>
            {' · '}ušetřeno{' '}
            <span className={cn('font-medium', saved >= 0 ? 'text-green' : 'text-red')}>
              {saved >= 0 ? '+' : '−'}
              {fczk(Math.abs(saved))}
            </span>
          </>
        )}
        {(kind === 'all' || kind === 'investment') && (
          <>
            {' · '}investice <span className="font-medium text-foreground">{fczk(invested)}</span>
          </>
        )}
      </p>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Tabs value={kind} onValueChange={(k) => setSearch({ kind: k === 'all' ? undefined : (k as KindFilter), category: undefined })}>
          <TabsList>
            {(Object.keys(KIND_LABELS) as KindFilter[]).map((k) => (
              <TabsTrigger key={k} value={k} className="px-3">
                {KIND_LABELS[k]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {kind !== 'investment' && (
          <CategoryPicker
            kind={kind}
            categories={state.categories}
            value={search.category ?? null}
            onChange={(id) => setSearch({ category: id || undefined })}
            allowAll
            label="Kategorie"
            triggerClassName="flex h-9 items-center gap-2 rounded-full border border-separator bg-card px-3 text-sm hover:bg-raised focus-visible:ring-[3px] focus-visible:ring-blue/50"
            trigger={
              <>
                {pickedCategory && (
                  <CategoryIcon categoryId={pickedCategory.id} kind={pickedCategory.kind} categories={state.categories} size={20} />
                )}
                <span>{pickedCategory ? pickedCategory.name : 'Všechny kategorie'}</span>
                <ChevronDown className="size-4 text-muted-foreground" />
              </>
            }
          />
        )}
        <Select
          value={search.month ? String(search.month) : 'all'}
          onValueChange={(v) => setSearch({ month: v === 'all' ? undefined : Number(v) })}
        >
          <SelectTrigger aria-label="Měsíc" className="h-9 rounded-full border-separator bg-card">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Celý rok</SelectItem>
            {MONTHS.map((m, i) => (
              <SelectItem key={m} value={String(i + 1)}>
                {m}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Hledat"
            type="search"
            className="h-9 rounded-full border-separator bg-card pl-9"
            placeholder="Hledat v popisu…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSearch({ q: e.target.value || undefined });
            }}
          />
        </div>
      </div>

      <YearHeatmap
        transactions={heatRows}
        year={year}
        kind={heatKind}
        month={search.month}
        onPickMonth={(m) => setSearch({ month: m })}
        onPickDay={(date) => setReveal((r) => ({ date, seq: (r?.seq ?? 0) + 1 }))}
      />

      <TxList
        transactions={rows}
        categories={state.categories}
        showQuickAdd
        defaults={defaults}
        empty={emptyState}
        reveal={reveal}
      />
    </div>
  );
}
