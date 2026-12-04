import { defaultRangeExtractor, useWindowVirtualizer } from '@tanstack/react-virtual';
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Category, Transaction, TransactionInput } from '../../../shared/types';
import { useRemoveTransaction, useUpdateTransaction } from '@/lib/api';
import { fczk } from '@/lib/format';
import { dayIndex, groupByDay } from '@/lib/txEdit';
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
  /** a day picked elsewhere (heatmap): scroll to it and make it glow briefly; a new `seq` repeats it */
  reveal?: { date: string; seq: number };
}

const dayFmt = new Intl.DateTimeFormat('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' });
const dayLabel = (iso: string) => dayFmt.format(new Date(`${iso}T00:00:00`));
const dayTotal = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fczk(Math.abs(n))}`;
/** rough day height before it is measured: header + rows + the gap below */
const DAY_HEAD = 26;
const ROW = 63;
const DAY_GAP = 20;

/**
 * Day-grouped, spreadsheet-like transaction list. Owns keyboard focus (↑/↓ between rows,
 * Enter edits, Delete removes) and the single field that is being edited.
 */
export function TxList({ transactions, categories, showQuickAdd = false, defaults, empty, reveal }: TxListProps) {
  const groups = useMemo(() => groupByDay(transactions), [transactions]);
  const order = useMemo(() => groups.flatMap((g) => g.items.map((t) => t.id)), [groups]);
  /** transaction id → index of its day */
  const groupOf = useMemo(() => new Map(groups.flatMap((g, i) => g.items.map((t) => [t.id, i] as const))), [groups]);
  const byId = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);
  const banks = useMemo(
    () => [...new Set([...DEFAULT_BANKS, ...transactions.map((t) => t.bank).filter(Boolean)])],
    [transactions],
  );

  const [focusedId, setFocusedId] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ id: number; field: RowField } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const { update } = useUpdateTransaction();
  const { remove } = useRemoveTransaction();

  // Virtual list: only the days near the screen are in the DOM. The page itself scrolls,
  // so the list measures where it starts on the page (scrollMargin).
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  // after every render, as anything above the list may have changed height; the setter bails out when nothing moved
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const top = (listRef.current?.getBoundingClientRect().top ?? 0) + window.scrollY;
    setScrollMargin((cur) => (Math.abs(cur - top) < 1 ? cur : top));
  });
  useEffect(() => {
    const onResize = () => {
      const top = (listRef.current?.getBoundingClientRect().top ?? 0) + window.scrollY;
      setScrollMargin((cur) => (Math.abs(cur - top) < 1 ? cur : top));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // the day being edited or focused stays rendered even off screen, so typing and focus survive scrolling
  const activeId = editing?.id ?? focusedId;
  const pinned = activeId === null ? undefined : groupOf.get(activeId);
  // no React Compiler here; the memoised actions read the virtualizer through `latest`, never a stale copy
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useWindowVirtualizer({
    count: groups.length,
    estimateSize: (i) => DAY_HEAD + (groups[i]?.items.length ?? 0) * ROW + DAY_GAP,
    getItemKey: (i) => groups[i]?.date ?? i,
    overscan: 4,
    scrollMargin,
    // keep a scrolled-to day clear of the sticky top bar
    scrollPaddingStart: 72,
    rangeExtractor: (range) => {
      const base = defaultRangeExtractor(range);
      return pinned === undefined || base.includes(pinned) ? base : [...base, pinned].toSorted((a, b) => a - b);
    },
  });

  // Latest values for the stable callbacks below (rows are memoised on `actions`).
  const latest = useRef({ update, remove, order, groupOf, virtualizer, groups });
  useLayoutEffect(() => {
    latest.current = { update, remove, order, groupOf, virtualizer, groups };
  });

  // reveal: wait two frames so a month filter set by the same click has narrowed the list first
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!reveal) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const { groups: gs, virtualizer: v } = latest.current;
        const i = dayIndex(
          gs.map((g) => g.date),
          reveal.date,
        );
        if (i < 0) return;
        v.scrollToIndex(i, { align: 'start' });
        setFlash(gs[i]!.date);
        timer = setTimeout(() => setFlash(null), 1600);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [reveal]);

  const actions = useMemo(() => {
    const neighbour = (id: number, dir: 1 | -1): number | null => {
      const o = latest.current.order;
      const i = o.indexOf(id);
      return i < 0 ? null : (o[i + dir] ?? null);
    };
    const focusRow = (id: number) => {
      setFocusedId(id);
      const find = () => containerRef.current?.querySelector<HTMLElement>(`[data-tx-id="${id}"]`);
      requestAnimationFrame(() => {
        const el = find();
        if (el) {
          el.focus({ preventScroll: false });
          return;
        }
        // its day is not rendered yet: scroll there, then focus once it is
        const gi = latest.current.groupOf.get(id);
        if (gi === undefined) return;
        latest.current.virtualizer.scrollToIndex(gi, { align: 'auto' });
        let tries = 0;
        const retry = () => {
          const e = find();
          if (e) e.focus({ preventScroll: false });
          else if (tries++ < 10) requestAnimationFrame(retry);
        };
        requestAnimationFrame(retry);
      });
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
      {showQuickAdd && (
        <QuickAdd
          key={`${defaults?.kind ?? ''}|${defaults?.categoryId ?? ''}`}
          categories={categories}
          defaults={defaults}
          banks={banks}
        />
      )}
      <div ref={containerRef} onKeyDown={onKeyDown}>
        {groups.length === 0 &&
          (empty ?? (
          <p className="rounded-[18px] bg-card px-4 py-8 text-center text-sm text-muted-foreground">Žádné transakce.</p>
          ))}
        <div ref={listRef} className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((v) => {
          const g = groups[v.index]!;
          return (
          <section
            key={v.key}
            data-index={v.index}
            ref={virtualizer.measureElement}
            aria-label={dayLabel(g.date)}
            className={cn('absolute inset-x-0 top-0', v.index < groups.length - 1 && 'pb-5')}
            style={{ transform: `translateY(${v.start - virtualizer.options.scrollMargin}px)` }}
          >
            <header className="mb-1.5 flex items-baseline justify-between px-4 text-[12px] font-medium text-muted-foreground">
              <span>{dayLabel(g.date)}</span>
              <span className={cn('tabular-nums', g.total > 0 && 'text-green')}>{dayTotal(g.total)}</span>
            </header>
            <div
              className={cn(
                'flex flex-col gap-px rounded-[18px] bg-card p-1 transition-shadow duration-700 ease-out',
                flash === g.date && 'shadow-[0_0_0_2px_var(--color-blue)]',
              )}
            >
              {g.items.map((t) => (
                <TxRow
                  key={t.id}
                  tx={t}
                  categories={categories}
                  focused={focusedId === t.id}
                  tabbable={tabbableId === t.id}
                  editing={editing?.id === t.id ? editing.field : null}
                  actions={actions}
                  banks={banks}
                />
              ))}
            </div>
          </section>
          );
        })}
        </div>
      </div>
    </div>
  );
}
