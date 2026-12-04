import { ChevronDown, Ellipsis, Trash2 } from 'lucide-react';
import { memo } from 'react';
import type { Category, Transaction } from '../../../shared/types';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { fczk } from '@/lib/format';
import { type TxField, withField } from '@/lib/txEdit';
import { cn } from '@/lib/utils';
import { CategoryIcon } from './CategoryIcon';
import { CategoryPicker } from './CategoryPicker';
import { type DoneReason, InlineField } from './InlineField';

/** Editable fields of a row, in Tab order. 'category' edits `note` for investments. */
export const ROW_FIELDS = ['description', 'amount', 'date', 'bank', 'category'] as const;
export type RowField = (typeof ROW_FIELDS)[number];

/** Stable callbacks owned by TxList (focus + edit state, saving). */
export interface TxRowActions {
  focus(id: number): void;
  start(id: number, field: RowField): void;
  done(id: number, field: RowField, reason: DoneReason): void;
  tab(id: number, field: RowField, shift: boolean): void;
  save(next: Transaction, prev: Transaction): void;
  remove(tx: Transaction): void;
}

export interface TxRowProps {
  tx: Transaction;
  categories: Category[];
  focused: boolean;
  /** Roving tabindex: exactly one row in the list is in the Tab order. */
  tabbable?: boolean;
  editing?: RowField | null;
  actions?: TxRowActions;
  banksListId?: string;
}

const NOOP: TxRowActions = { focus() {}, start() {}, done() {}, tab() {}, save() {}, remove() {} };
const shortDate = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric' });

export const amountInput = (n: number) => String(n).replace('.', ',');
/** Money in is "+", money out "−". Income is in; expenses and investment buys are out; a sale (negative investment) is in. */
export const signedAmount = (tx: Transaction) => {
  const into = tx.kind === 'income' || tx.amount < 0;
  return `${into ? '+' : '−'}${fczk(Math.abs(tx.amount))}`;
};

export const TxRow = memo(function TxRow({
  tx,
  categories,
  focused,
  tabbable = focused,
  editing = null,
  actions = NOOP,
  banksListId,
}: TxRowProps) {
  const isInvestment = tx.kind === 'investment';
  const cat = tx.categoryId ? categories.find((c) => c.id === tx.categoryId) : undefined;
  const catLabel = isInvestment ? tx.note || 'Investice' : (cat?.name ?? tx.categoryId ?? 'Nezařazeno');

  const commit = (field: RowField, raw: string): string | null => {
    const key: TxField = field === 'category' ? (isInvestment ? 'note' : 'categoryId') : field;
    const r = withField(tx, key, raw);
    if (!r.ok) return r.error;
    if (r.tx[key] !== tx[key]) actions.save(r.tx, tx);
    return null;
  };

  const field = (f: RowField) => ({
    editing: editing === f,
    onStart: () => actions.start(tx.id, f),
    onDone: (reason: DoneReason) => actions.done(tx.id, f, reason),
    onTab: (shift: boolean) => actions.tab(tx.id, f, shift),
    onCommit: (raw: string) => commit(f, raw),
  });

  return (
    <div
      data-tx-id={tx.id}
      tabIndex={tabbable ? 0 : -1}
      aria-label={`${tx.description || 'Bez popisu'}, ${signedAmount(tx)}`}
      data-focused={focused || undefined}
      onFocus={() => actions.focus(tx.id)}
      className={cn(
        'group relative grid grid-cols-[34px_minmax(0,1fr)_auto_24px] items-center gap-x-3 rounded-[12px] px-3 py-2.5 outline-none transition-colors duration-150',
        'not-first:before:absolute not-first:before:inset-x-3 not-first:before:top-0 not-first:before:h-px not-first:before:bg-border',
        focused && 'focus-within:bg-blue/8 focus-within:ring-2 focus-within:ring-blue focus-within:ring-inset focus-within:before:hidden',
        editing && 'bg-blue/8 ring-2 ring-blue ring-inset before:hidden',
      )}
    >
      <CategoryIcon categoryId={tx.categoryId} kind={tx.kind} categories={categories} />

      <div className="flex min-w-0 flex-col items-start">
        <InlineField
          {...field('description')}
          type="text"
          label="Popis"
          value={tx.description}
          display={tx.description || <span className="text-muted-foreground">Bez popisu</span>}
          className="w-full truncate text-[15px] font-medium"
        />
        <div className="flex min-w-0 max-w-full items-center gap-1 text-[12px] text-muted-foreground">
          {isInvestment ? (
            <InlineField {...field('category')} type="text" label="Kam" value={tx.note} display={catLabel} className="truncate text-[12px]" />
          ) : (
            <CategoryPicker
              kind={tx.kind}
              categories={categories}
              value={tx.categoryId}
              open={editing === 'category'}
              onOpenChange={(open, reason) => (open ? actions.start(tx.id, 'category') : actions.done(tx.id, 'category', reason))}
              onTab={(shift) => actions.tab(tx.id, 'category', shift)}
              onChange={(id) => void commit('category', id)}
              restoreFocus={false}
              triggerTabIndex={-1}
              triggerClassName="-mx-1.5 min-w-0 px-1.5 hover:bg-raised hover:text-foreground data-[state=open]:bg-blue/12 data-[state=open]:text-blue"
              trigger={
                <span className={cn('flex items-center gap-0.5 truncate', !cat && 'text-orange')}>
                  {catLabel}
                  <ChevronDown size={12} className="hidden shrink-0 opacity-60 group-hover:inline" />
                </span>
              }
            />
          )}
          <span aria-hidden>·</span>
          <InlineField
            {...field('bank')}
            type="text"
            label="Banka"
            value={tx.bank}
            list={banksListId}
            display={<span className="capitalize">{tx.bank || '—'}</span>}
            className="text-[12px]"
            inputClassName="w-24"
          />
        </div>
      </div>

      <div className="flex flex-col items-end">
        <InlineField
          {...field('amount')}
          type="amount"
          label="Částka"
          value={amountInput(tx.amount)}
          display={<span className={cn('num', (tx.kind === 'income' || tx.amount < 0) && 'text-green')}>{signedAmount(tx)}</span>}
          className="items-end text-right text-[15px] font-semibold tabular-nums"
          inputClassName="w-32 text-right"
        />
        <InlineField
          {...field('date')}
          type="date"
          label="Datum"
          value={tx.date}
          display={shortDate.format(new Date(`${tx.date}T00:00:00`))}
          className="items-end text-right text-[12px] text-muted-foreground tabular-nums"
          inputClassName="w-36 text-foreground"
        />
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger
          tabIndex={-1}
          aria-label="Další akce"
          className="grid size-6 place-items-center rounded-full text-muted-foreground opacity-0 outline-none transition-opacity duration-150 hover:bg-raised hover:text-foreground group-hover:opacity-100 group-data-focused:opacity-100 data-[state=open]:opacity-100"
        >
          <Ellipsis size={16} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="rounded-[12px] border-separator bg-card">
          <DropdownMenuItem variant="destructive" onSelect={() => actions.remove(tx)}>
            <Trash2 />
            Smazat
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
});
