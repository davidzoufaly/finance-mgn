import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import type { Category, Transaction, TransactionInput, TransactionKind } from '../../shared/types.ts';
import { Empty, PageHeader, Stat } from '../components/ui';
import { useDeleteTransaction, useFinance, useSaveTransaction } from '../lib/api';
import { MONTHS } from '../lib/calc';
import { fczk, fdate } from '../lib/format';
import { useToday, useYear } from '../lib/year';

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

const KIND_LABEL: Record<TransactionKind, string> = { expense: 'Výdaj', income: 'Příjem', investment: 'Investice' };
const BANKS = ['fio', 'air', 'uni', 'revolut', 'cash'];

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

function TxForm({
  initial,
  categories,
  onDone,
  submitLabel,
}: {
  initial: TransactionInput & { id?: number };
  categories: Category[];
  onDone: () => void;
  submitLabel: string;
}) {
  const [t, setT] = useState(initial);
  const save = useSaveTransaction();
  const set = <K extends keyof TransactionInput>(k: K, v: TransactionInput[K]) => setT((p) => ({ ...p, [k]: v }));

  return (
    <form
      className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[auto_auto_1fr_auto_auto_2fr_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(t, { onSuccess: onDone });
      }}
    >
      <select
        aria-label="Typ"
        className="field"
        value={t.kind}
        onChange={(e) => {
          const kind = e.target.value as TransactionKind;
          setT((p) => ({ ...p, kind, categoryId: null }));
        }}
      >
        {(Object.keys(KIND_LABEL) as TransactionKind[]).map((k) => (
          <option key={k} value={k}>
            {KIND_LABEL[k]}
          </option>
        ))}
      </select>
      <input aria-label="Datum" type="date" className="field" value={t.date} onChange={(e) => set('date', e.target.value)} required />
      {t.kind === 'investment' ? (
        <input aria-label="Kam" className="field" placeholder="Kam (např. Trading 212)" value={t.note} onChange={(e) => set('note', e.target.value)} />
      ) : (
        <CategorySelect kind={t.kind} categories={categories} value={t.categoryId ?? ''} onChange={(v) => set('categoryId', v || null)} />
      )}
      <input
        aria-label="Částka v Kč"
        type="number"
        min="0"
        step="1"
        className="field num w-28"
        placeholder="Kč"
        value={t.amount || ''}
        onChange={(e) => set('amount', Number(e.target.value))}
        required
      />
      <input aria-label="Banka" list="banks" className="field w-24" placeholder="banka" value={t.bank} onChange={(e) => set('bank', e.target.value)} />
      <input aria-label="Popis" className="field" placeholder="Popis" value={t.description} onChange={(e) => set('description', e.target.value)} />
      <div className="flex gap-1">
        <button type="submit" className="btn-primary" disabled={save.isPending}>
          {submitLabel}
        </button>
        <button type="button" className="btn-ghost" onClick={onDone}>
          Zrušit
        </button>
      </div>
      {save.error && <p className="col-span-full text-sm text-clay">{save.error.message}</p>}
    </form>
  );
}

function TransactionsPage() {
  const year = useYear();
  const state = useFinance(year);
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const del = useDeleteTransaction();
  const now = useToday();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);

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
  const blank: TransactionInput = {
    kind: kind === 'all' ? 'expense' : kind,
    categoryId: null,
    amount: 0,
    date: year === now.getFullYear() ? now.toISOString().slice(0, 10) : `${year}-12-31`,
    bank: 'fio',
    description: '',
    note: '',
  };

  const catLabel = (t: Transaction) => {
    if (t.kind === 'investment') return t.note || 'Investice';
    const c = t.categoryId ? catById.get(t.categoryId) : undefined;
    return c ? `${c.id} · ${c.name}` : (t.categoryId ?? '—');
  };

  return (
    <div>
      <PageHeader title="Transakce">
        {!adding && (
          <button type="button" className="btn-primary" onClick={() => setAdding(true)}>
            + Přidat
          </button>
        )}
      </PageHeader>
      <datalist id="banks">
        {BANKS.map((b) => (
          <option key={b} value={b} />
        ))}
      </datalist>

      {adding && (
        <div className="mb-6 rounded-none bg-paper-2 p-4">
          <TxForm initial={blank} categories={state.categories} onDone={() => setAdding(false)} submitLabel="Uložit" />
        </div>
      )}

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

      {rows.length === 0 ? (
        <Empty title="Nic tu není">Zkus jiný filtr, nebo přidej transakci tlačítkem nahoře.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-none border border-rule">
          <table className="w-full text-sm">
            <thead className="bg-paper-2 text-left text-ink-3">
              <tr>
                <th className="px-2 py-1 font-medium">Datum</th>
                <th className="px-2 py-1 font-medium">Kategorie</th>
                <th className="num px-2 py-1 font-medium">Částka</th>
                <th className="px-2 py-1 font-medium">Banka</th>
                <th className="px-2 py-1 font-medium">Popis</th>
                <th className="px-2 py-1" />
              </tr>
            </thead>
            <tbody>
              {rows.map((t) =>
                editing === t.id ? (
                  <tr key={t.id} className="border-t border-rule bg-paper-2">
                    <td colSpan={6} className="p-3">
                      <TxForm initial={t} categories={state.categories} onDone={() => setEditing(null)} submitLabel="Uložit" />
                    </td>
                  </tr>
                ) : (
                  <tr key={t.id} className="group border-t border-rule/60 hover:bg-paper-2/50">
                    <td className="whitespace-nowrap px-2 py-0.5 text-ink-2">{fdate(t.date)}</td>
                    <td className="whitespace-nowrap px-2 py-0.5">
                      {kind === 'all' && <span className="eyebrow mr-2">{KIND_LABEL[t.kind]}</span>}
                      {catLabel(t)}
                    </td>
                    <td className={`num px-2 py-0.5 ${t.kind === 'income' ? 'text-moss' : ''}`}>{fczk(t.amount)}</td>
                    <td className="px-2 py-0.5 text-ink-3">{t.bank}</td>
                    <td className="max-w-[40ch] truncate px-2 py-0.5 text-ink-2" title={t.description}>
                      {t.description}
                    </td>
                    <td className="whitespace-nowrap px-2 py-0.5 text-right opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      <button type="button" className="text-xs text-ink-2 hover:text-ink" onClick={() => setEditing(t.id)}>
                        upravit
                      </button>
                      <button
                        type="button"
                        className="ml-3 text-xs text-ink-3 hover:text-clay"
                        onClick={() => {
                          if (confirm(`Smazat ${fczk(t.amount)} z ${fdate(t.date)}?`)) del.mutate(t.id);
                        }}
                      >
                        smazat
                      </button>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
