import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useMemo } from 'react';
import type { Category, TransactionKind } from '../../shared/types.ts';
import { TxList } from '@/components/tx/TxList';
import { PageHeader, Stat } from '../components/ui';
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


function CategorySelect({
  kind,
  categories,
  value,
  onChange,
  allowAll,
  className = '',
}: {
  kind: TransactionKind | 'all';
  categories: Category[];
  value: string;
  onChange: (v: string) => void;
  allowAll?: boolean;
  className?: string;
}) {
  const relevant = categories.filter((c) => kind === 'all' || c.kind === kind);
  const parents = relevant.filter((c) => c.parentId === null);
  return (
    <select aria-label="Kategorie" className={`field ${className}`} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{allowAll ? 'Všechny kategorie' : '— vyber —'}</option>
      {parents.map((p) => {
        const kids = relevant.filter((c) => c.parentId === p.id);
        if (kids.length === 0)
          return (
            <option key={p.id} value={p.id}>
              {p.id} · {p.name}
            </option>
          );
        return (
          <optgroup key={p.id} label={`${p.id} · ${p.name}`}>
            {allowAll && <option value={p.id}>{p.id} · vše</option>}
            {kids.map((k) => (
              <option key={k.id} value={k.id}>
                {k.id} · {k.name}
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}

function TransactionsPage() {
  const year = useYear();
  const state = useFinance(year);
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const now = useToday();

  const kind = search.kind ?? 'all';
  const setSearch = (patch: Partial<TxSearch>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true });

  const catById = useMemo(() => new Map(state.categories.map((c) => [c.id, c])), [state.categories]);

  const rows = useMemo(() => {
    const q = search.q?.toLowerCase();
    return state.transactions.filter((t) => {
      if (kind !== 'all' && t.kind !== kind) return false;
      if (search.category) {
        const c = t.categoryId ? catById.get(t.categoryId) : undefined;
        if (t.categoryId !== search.category && c?.parentId !== search.category) return false;
      }
      if (search.month && Number(t.date.slice(5, 7)) !== search.month) return false;
      if (q && !`${t.description} ${t.note} ${t.bank} ${t.amount}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [state.transactions, kind, search.category, search.month, search.q, catById]);

  const total = rows.reduce((a, t) => a + t.amount, 0);
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const defaults = {
    kind: kind === 'all' ? ('expense' as const) : kind,
    categoryId: search.category ?? null,
    date: year === now.getFullYear() ? today : `${year}-12-31`,
  };

  return (
    <div>
      <PageHeader title="Transakce" />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="inline-flex border border-rule text-xs" role="tablist">
          {(['all', 'expense', 'income', 'investment'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              onClick={() => setSearch({ kind: k === 'all' ? undefined : k, category: undefined })}
              className={`px-2 py-0.5 ${kind === k ? 'bg-c1 text-paper' : 'text-ink-2 hover:text-ink'}`}
            >
              {k === 'all' ? 'Vše' : k === 'investment' ? 'Investice' : k === 'expense' ? 'Výdaje' : 'Příjmy'}
            </button>
          ))}
        </div>
        {kind !== 'investment' && (
          <CategorySelect
            kind={kind}
            categories={state.categories}
            value={search.category ?? ''}
            onChange={(v) => setSearch({ category: v || undefined })}
            allowAll
          />
        )}
        <select
          aria-label="Měsíc"
          className="field"
          value={search.month ?? ''}
          onChange={(e) => setSearch({ month: e.target.value ? Number(e.target.value) : undefined })}
        >
          <option value="">Celý rok</option>
          {MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>
              {m}
            </option>
          ))}
        </select>
        <input
          aria-label="Hledat"
          type="search"
          className="field min-w-48 flex-1"
          placeholder="Hledat v popisu…"
          defaultValue={search.q}
          onChange={(e) => setSearch({ q: e.target.value || undefined })}
        />
      </div>

      <div className="mb-4 flex gap-8">
        <Stat label="Počet" value={rows.length} />
        <Stat label="Součet" value={fczk(total)} />
      </div>

      <TxList transactions={rows} categories={state.categories} showQuickAdd defaults={defaults} />
    </div>
  );
}
