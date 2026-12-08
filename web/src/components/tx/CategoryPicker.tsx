import { Check } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import type { Category, TransactionKind } from '../../../shared/types';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { CategoryIcon } from './CategoryIcon';
import type { DoneReason } from './InlineField';

export interface CategoryPickerProps {
  /** 'all' lists both expense and income categories (filters). */
  kind: TransactionKind | 'all';
  categories: Category[];
  value: string | null;
  /** '' means "Nezařazeno" (no category), or "Všechny" when allowAll is set. */
  onChange(id: string): void;
  /** Content of the trigger button. */
  trigger: ReactNode;
  triggerClassName?: string;
  label?: string;
  /** Controlled open state; omit for local state. */
  open?: boolean;
  onOpenChange?(open: boolean, reason: DoneReason): void;
  /** Tab/Shift+Tab inside the picker; without it Tab just closes the picker. */
  onTab?(shift: boolean): void;
  /** Return focus to the trigger on close (default). Turn off when the parent manages focus. */
  restoreFocus?: boolean;
  /** -1 keeps the trigger out of the Tab order (rows use roving focus). */
  triggerTabIndex?: number;
  /** Filter mode: offers "Všechny" (value null / '') instead of "Nezařazeno". */
  allowAll?: boolean;
}

const NONE = '__none__';
const itemValue = (c: Category) => `${c.id} ${c.name}`;
const normalize = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Searchable category popover (Command), grouped by parent category. */
export function CategoryPicker({
  kind,
  categories,
  value,
  onChange,
  trigger,
  triggerClassName,
  label = 'Kategorie',
  open,
  onOpenChange,
  onTab,
  restoreFocus = true,
  triggerTabIndex,
  allowAll = false,
}: CategoryPickerProps) {
  const [localOpen, setLocalOpen] = useState(false);
  const isOpen = open ?? localOpen;
  const setOpen = (o: boolean, reason: DoneReason) => {
    if (open === undefined) setLocalOpen(o);
    onOpenChange?.(o, reason);
  };

  const groups = useMemo(() => {
    const bySort = (a: Category, b: Category) => a.sort - b.sort || a.id.localeCompare(b.id);
    const own = categories.filter((c) => kind === 'all' || c.kind === kind);
    return own
      .filter((c) => c.parentId === null)
      .toSorted(bySort)
      .map((parent) => ({ parent, kids: own.filter((c) => c.parentId === parent.id).toSorted(bySort) }));
  }, [categories, kind]);

  const current = value ? categories.find((c) => c.id === value) : undefined;

  const pick = (id: string) => {
    onChange(id);
    setOpen(false, 'enter');
  };

  return (
    <Popover open={isOpen} onOpenChange={(o) => setOpen(o, 'blur')}>
      <PopoverTrigger
        tabIndex={triggerTabIndex}
        aria-label={label}
        className={cn('rounded-md outline-none transition-colors duration-150', triggerClassName)}
      >
        {trigger}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-72 overflow-hidden rounded-[14px] border-separator bg-card p-0 shadow-xl shadow-black/60"
        onEscapeKeyDown={(e) => {
          e.preventDefault();
          setOpen(false, 'escape');
        }}
        onCloseAutoFocus={(e) => {
          if (!restoreFocus) e.preventDefault();
        }}
      >
        <Command
          className="bg-card"
          defaultValue={current ? itemValue(current) : undefined}
          onKeyDown={(e) => {
            if (e.key !== 'Tab') return;
            e.preventDefault();
            if (onTab) onTab(e.shiftKey);
            else setOpen(false, 'escape');
          }}
        >
          <CommandInput placeholder="Hledat kategorii…" />
          <CommandList className="max-h-[320px]">
            <CommandEmpty>Nic nenalezeno.</CommandEmpty>
            {groups.map(({ parent, kids }) => (
              <CommandGroup key={parent.id} heading={parent.name}>
                {[parent, ...kids].map((c) => (
                  <CommandItem
                    key={c.id}
                    value={itemValue(c)}
                    keywords={[normalize(c.name), normalize(parent.name)]}
                    onSelect={() => pick(c.id)}
                    className={cn('rounded-lg', c !== parent && 'pl-6')}
                  >
                    <CategoryIcon categoryId={c.id} kind={c.kind} categories={categories} size={20} />
                    <span className="truncate">{c.name}</span>
                    {value === c.id && <Check className="ml-auto text-blue" />}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
            <CommandGroup>
              {allowAll ? (
                <CommandItem value={NONE} keywords={['vse', 'vsechny']} onSelect={() => pick('')} className="rounded-lg">
                  <span className="text-muted-foreground">Všechny kategorie</span>
                  {value === null && <Check className="ml-auto text-blue" />}
                </CommandItem>
              ) : (
              <CommandItem value={NONE} keywords={['nezarazeno', 'zadna']} onSelect={() => pick('')} className="rounded-lg">
                <CategoryIcon categoryId={null} kind={kind === 'all' ? 'expense' : kind} categories={categories} size={20} />
                <span className="text-muted-foreground">Nezařazeno</span>
                {value === null && <Check className="ml-auto text-blue" />}
              </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
