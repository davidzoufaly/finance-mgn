import { ChevronDown, Plus } from 'lucide-react';
import { type ComponentProps, type FormEvent, useRef, useState } from 'react';
import type { Category, TransactionInput, TransactionKind } from '../../../shared/types';
import { useAddTransaction } from '@/lib/api';
import { withField } from '@/lib/txEdit';
import { cn } from '@/lib/utils';
import { CategoryIcon } from './CategoryIcon';
import { CategoryPicker } from './CategoryPicker';

export const DEFAULT_BANKS = ['fio', 'air', 'rev', 'uni', 'kb', 'cash'];
const KINDS: [TransactionKind, string][] = [
  ['expense', 'Výdaj'],
  ['income', 'Příjem'],
  ['investment', 'Investice'],
];
const LAST_BANK = 'lastBank';

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const lastBank = () => {
  try {
    return localStorage.getItem(LAST_BANK) || 'fio';
  } catch {
    return 'fio';
  }
};

const fieldCls =
  'h-9 min-w-0 rounded-[10px] bg-raised px-3 text-sm text-foreground outline-none transition-shadow duration-150 placeholder:text-muted-foreground focus:ring-2 focus:ring-blue [color-scheme:dark]';

/** A select with the same chevron (size, colour, 8px from the edge) as the category picker, not the browser's arrow. */
function Select({ width, className, ...props }: ComponentProps<'select'> & { width: string }) {
  return (
    <span className={cn('relative flex', width)}>
      <select {...props} className={cn(fieldCls, 'w-full cursor-pointer appearance-none pr-7 pl-2', className)} />
      <ChevronDown size={14} aria-hidden className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground" />
    </span>
  );
}

export interface QuickAddProps {
  categories: Category[];
  defaults?: Partial<TransactionInput>;
  /** banks offered in the bank dropdown */
  banks?: string[];
}

/** Always-visible add row. Enter adds and clears; kind, date and bank stay. */
export function QuickAdd({ categories, defaults, banks = DEFAULT_BANKS }: QuickAddProps) {
  const { add } = useAddTransaction();
  const [kind, setKind] = useState<TransactionKind>(defaults?.kind ?? 'expense');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(defaults?.categoryId ?? null);
  const [note, setNote] = useState('');
  const [date, setDate] = useState(defaults?.date ?? todayIso());
  const [bank, setBank] = useState(() => defaults?.bank ?? lastBank());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const descRef = useRef<HTMLInputElement>(null);

  const switchKind = (k: TransactionKind) => {
    setKind(k);
    setCategoryId(k === defaults?.kind ? (defaults.categoryId ?? null) : null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const input: TransactionInput = {
      kind,
      categoryId: kind === 'investment' ? null : categoryId,
      amount: 0,
      date,
      bank: bank.trim() || 'fio',
      description: description.trim(),
      note: kind === 'investment' ? note.trim() : (defaults?.note ?? ''),
    };
    const a = withField({ id: 0, ...input }, 'amount', amount);
    if (!a.ok) return setError(amount.trim() ? a.error : 'Zadej částku.');
    const d = withField(a.tx, 'date', date);
    if (!d.ok) return setError(d.error);
    setError(null);
    setBusy(true);
    try {
      const { id: _id, ...tx } = d.tx;
      await add(tx);
      try {
        localStorage.setItem(LAST_BANK, tx.bank);
      } catch {
        /* storage unavailable: default stays fio */
      }
      setDescription('');
      setAmount('');
      setNote('');
      setCategoryId(defaults?.kind === kind ? (defaults.categoryId ?? null) : null);
      descRef.current?.focus();
    } catch {
      /* add() already showed a toast; keep the row filled so nothing is lost */
    } finally {
      setBusy(false);
    }
  };

  const cat = categoryId ? categories.find((c) => c.id === categoryId) : undefined;

  return (
    <form onSubmit={(e) => void submit(e)} className="mb-6 rounded-[18px] bg-card p-3" aria-label="Rychlé přidání">
      <div className="flex flex-wrap items-center gap-2">
        {/* kind as the first field of the row (was a pill switch above it) */}
        <Select aria-label="Typ" width="w-28" value={kind} onChange={(e) => switchKind(e.target.value as typeof kind)}>
          {KINDS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
        <input
          ref={descRef}
          aria-label="Popis"
          placeholder="Popis"
          className={cn(fieldCls, 'flex-[2_1_12rem]')}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <input
          aria-label="Částka"
          aria-invalid={error ? true : undefined}
          placeholder="Částka"
          inputMode="decimal"
          className={cn(fieldCls, 'num w-28', error && 'ring-2 ring-red')}
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value);
            setError(null);
          }}
        />
        {kind === 'investment' ? (
          <input
            aria-label="Kam"
            placeholder="Kam (např. Trading 212)"
            className={cn(fieldCls, 'flex-[1_1_9rem]')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        ) : (
          <CategoryPicker
            kind={kind}
            categories={categories}
            value={categoryId}
            onChange={(id) => setCategoryId(id || null)}
            triggerClassName={cn(fieldCls, 'flex flex-[1_1_9rem] items-center gap-2 px-2 text-left focus-visible:ring-2 focus-visible:ring-blue')}
            trigger={
              <>
                <CategoryIcon categoryId={categoryId} kind={kind} categories={categories} size={22} />
                <span className={cn('flex-1 truncate', !cat && 'text-muted-foreground')}>{cat?.name ?? 'Kategorie'}</span>
                <ChevronDown size={14} className="text-muted-foreground" />
              </>
            }
          />
        )}
        <input
          type="date"
          aria-label="Datum"
          className={cn(fieldCls, 'w-36')}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        {/* a real dropdown: a <datalist> only offers what matches the current text, so "fio" hid the rest */}
        <Select aria-label="Banka" width="w-24" value={bank} onChange={(e) => setBank(e.target.value)}>
          {(banks.includes(bank) ? banks : [bank, ...banks]).map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </Select>
        <button
          type="submit"
          disabled={busy}
          title="Enter přidá"
          className="inline-flex h-9 items-center gap-1 rounded-full bg-blue px-4 text-sm font-medium text-white transition-opacity duration-150 hover:opacity-90 disabled:opacity-50"
        >
          <Plus size={16} />
          Přidat
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[12px] text-red">
          {error}
        </p>
      )}
    </form>
  );
}
