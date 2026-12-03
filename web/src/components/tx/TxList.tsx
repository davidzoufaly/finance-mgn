import { type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Category, Transaction, TransactionInput } from '../../../shared/types';
import { useRemoveTransaction, useUpdateTransaction } from '@/lib/api';
import { fczk } from '@/lib/format';
import { groupByDay } from '@/lib/txEdit';
import { cn } from '@/lib/utils';
import { DEFAULT_BANKS, QuickAdd } from './QuickAdd';
import { ROW_FIELDS, type RowField, TxRow, type TxRowActions } from './TxRow';

export interface TxListProps {
  transactions: Transaction[];
  categories: Category[];
  showQuickAdd?: boolean;
  defaults?: Partial<TransactionInput>;
  /** Replaces the default empty state. */
  empty?: ReactNode;
}

const dayFmt = new Intl.DateTimeFormat('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' });
const dayLabel = (iso: string) => dayFmt.format(new Date(`${iso}T00:00:00`));
const dayTotal = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fczk(Math.abs(n))}`;

/**
 * Day-grouped, spreadsheet-like transaction list. Owns keyboard focus (↑/↓ between rows,
 * Enter edits, Delete removes) and the single field that is being edited.
 */
export function TxList({ transactions, categories, showQuickAdd = false, defaults, empty }: TxListProps) {
  const groups = useMemo(() => groupByDay(transactions), [transactions]);
  const order = useMemo(() => groups.flatMap((g) => g.items.map((t) => t.id)), [groups]);
  const byId = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);
  const banks = useMemo(
    () => [...new Set([...DEFAULT_BANKS, ...transactions.map((t) => t.bank).filter(Boolean)])],
    [transactions],
  );
  const banksListId = useId();

  const [focusedId, setFocusedId] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ id: number; field: RowField } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const { update } = useUpdateTransaction();
  const { remove } = useRemoveTransaction();

  // Latest values for the stable callbacks below (rows are memoised on `actions`).
  const latest = useRef({ update, remove, order });
  useLayoutEffect(() => {
    latest.current = { update, remove, order };
  });

  const actions = useMemo(() => {
    const neighbour = (id: number, dir: 1 | -1): number | null => {
      const o = latest.current.order;
      const i = o.indexOf(id);
      return i < 0 ? null : (o[i + dir] ?? null);
    };
    const focusRow = (id: number) => {
      setFocusedId(id);
      requestAnimationFrame(() =>
        containerRef.current?.querySelector<HTMLElement>(`[data-tx-id="${id}"]`)?.focus({ preventScroll: false }),
      );
    };
    const a: TxRowActions & { focusRow(id: number): void; neighbour: typeof neighbour } = {
      neighbour,
      focusRow,
      focus: (id) => setFocusedId(id),
      start: (id, field) => {
        setFocusedId(id);
        setEditing({ id, field });
      },
      done: (id, field, reason) => {
        setEditing((cur) => (cur?.id === id && cur.field === field ? null : cur));
        if (reason !== 'blur') focusRow(id);
      },
      tab: (id, field, shift) => {
        const next = ROW_FIELDS[ROW_FIELDS.indexOf(field) + (shift ? -1 : 1)];
        if (next) {
          setEditing({ id, field: next });
          return;
        }
        // Past the first/last field: leave the row (back to the row itself, or on to the next one).
        setEditing(null);
        focusRow(shift ? id : (neighbour(id, 1) ?? id));
      },
      save: (next, prev) => latest.current.update(next, prev),
      remove: (tx) => {
        const n = neighbour(tx.id, 1) ?? neighbour(tx.id, -1);
        setEditing(null);
        latest.current.remove(tx);
        if (n !== null) focusRow(n);
      },
    };
    return a;
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea, [cmdk-root]')) return;
    const rowEl = target.closest<HTMLElement>('[data-tx-id]');
    if (!rowEl || !containerRef.current?.contains(rowEl)) return;
    const id = Number(rowEl.dataset.txId);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = actions.neighbour(id, e.key === 'ArrowDown' ? 1 : -1);
      if (n !== null) actions.focusRow(n);
      return;
    }
    if (target !== rowEl) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      actions.start(id, 'description');
    } else if (e.key === 'Delete' || (e.key === 'Backspace' && (e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      const tx = byId.get(id);
      if (tx) actions.remove(tx);
    }
  };

  const tabbableId = focusedId !== null && byId.has(focusedId) ? focusedId : (order[0] ?? null);

  return (
    <div>
      <datalist id={banksListId}>
        {banks.map((b) => (
          <option key={b} value={b} />
        ))}
      </datalist>
      {showQuickAdd && (
        <QuickAdd
          key={`${defaults?.kind ?? ''}|${defaults?.categoryId ?? ''}`}
          categories={categories}
          defaults={defaults}
          banksListId={banksListId}
        />
      )}
      <div ref={containerRef} onKeyDown={onKeyDown} className="flex flex-col gap-5">
        {groups.length === 0 &&
          (empty ?? (
          <p className="rounded-[18px] bg-card px-4 py-8 text-center text-sm text-muted-foreground">Žádné transakce.</p>
          ))}
        {groups.map((g) => (
          <section key={g.date} aria-label={dayLabel(g.date)}>
            <header className="mb-1.5 flex items-baseline justify-between px-4 text-[12px] font-medium text-muted-foreground">
              <span>{dayLabel(g.date)}</span>
              <span className={cn('tabular-nums', g.total > 0 && 'text-green')}>{dayTotal(g.total)}</span>
            </header>
            <div className="flex flex-col gap-px rounded-[18px] bg-card p-1">
              {g.items.map((t) => (
                <TxRow
                  key={t.id}
                  tx={t}
                  categories={categories}
                  focused={focusedId === t.id}
                  tabbable={tabbableId === t.id}
                  editing={editing?.id === t.id ? editing.field : null}
                  actions={actions}
                  banksListId={banksListId}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
