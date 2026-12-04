import { ChevronRight, CircleHelp } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { Category, TransactionKind } from '../../../shared/types';
import { CategoryIcon } from '@/components/tx/CategoryIcon';
import { categoryStyle } from '@/lib/categoryStyle';
import { fczk, fpct } from '@/lib/format';
import type { SpendLine } from '@/lib/spending';
import { cn } from '@/lib/utils';

/** `cat` value for the "Nezařazeno" row. */
export const UNCATEGORIZED = 'nezarazeno';

interface CategoryListProps {
  lines: SpendLine[];
  categories: Category[];
  kind: TransactionKind;
  selected: string | undefined;
  onSelect: (id: string | undefined) => void;
  uncategorized: { count: number; amount: number };
}

/** For expenses going over plan is bad (red); for incomes it is good (green). */
const overClass = (kind: TransactionKind) => (kind === 'income' ? 'text-green' : 'text-red');
const overBg = (kind: TransactionKind) => (kind === 'income' ? 'bg-green' : 'bg-red');

export function CategoryList({ lines, categories, kind, selected, onSelect, uncategorized }: CategoryListProps) {
  const parentOf = (id: string | undefined) => {
    if (!id) return undefined;
    if (id.endsWith(':direct')) return id.slice(0, -':direct'.length);
    return categories.find((c) => c.id === id)?.parentId ?? undefined;
  };
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const p = parentOf(selected);
    return new Set(p ? [p] : selected ? [selected] : []);
  });

  // Only categories with money in the period by default; the rest behind "Zobrazit vše".
  const [showAll, setShowAll] = useState(false);
  const visible = (l: SpendLine) => showAll || l.amount !== 0 || l.id === selected;
  const shown = lines.filter(visible);
  const hidden =
    lines.length - shown.length + shown.reduce((n, l) => n + l.children.filter((c) => !visible(c)).length, 0);

  const toggle = (id: string) => (selected === id ? onSelect(undefined) : onSelect(id));
  const clickParent = (line: SpendLine) => {
    const open = selected !== line.id;
    setExpanded((s) => {
      const n = new Set(s);
      if (open) n.add(line.id);
      else n.delete(line.id);
      return n;
    });
    toggle(line.id);
  };

  return (
    <ul className="-mx-2 flex flex-col">
      {shown.length === 0 && (
        <li className="px-2 py-3 text-sm text-muted-foreground">V tomto období zatím nic.</li>
      )}
      {shown.map((l) => {
        const isOpen = l.children.length > 0 && expanded.has(l.id);
        return (
          <li key={l.id}>
            <Line
              line={l}
              kind={kind}
              color={categoryStyle(l.id, categories, kind).color}
              active={selected === l.id}
              onClick={() => (l.children.length ? clickParent(l) : toggle(l.id))}
              icon={<CategoryIcon categoryId={l.id} kind={kind} categories={categories} size={30} />}
              chevron={l.children.length > 0 ? isOpen : undefined}
            />
            {isOpen && (
              <ul className="mb-1 ml-[46px] flex flex-col border-l border-separator/70 pl-1">
                {l.children.filter(visible).map((c) => (
                  <li key={c.id}>
                    <Line
                      line={c}
                      kind={kind}
                      color={categoryStyle(l.id, categories, kind).color}
                      active={selected === c.id}
                      onClick={() => toggle(c.id)}
                      small
                      icon={
                        <span
                          aria-hidden
                          className="size-2 shrink-0 rounded-full"
                          style={{ background: categoryStyle(l.id, categories, kind).color }}
                        />
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
      {(hidden > 0 || showAll) && (
        <li>
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="mt-1 w-full rounded-xl px-2 py-2 text-left text-xs text-muted-foreground transition-colors duration-150 ease-out hover:bg-raised hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-blue/50 focus-visible:outline-none"
          >
            {showAll ? 'Skrýt prázdné kategorie' : `Zobrazit vše (${hidden} bez pohybu)`}
          </button>
        </li>
      )}
      {uncategorized.count > 0 && (
        <li className="mt-1 border-t border-border pt-1">
          <button
            type="button"
            aria-pressed={selected === UNCATEGORIZED}
            onClick={() => toggle(UNCATEGORIZED)}
            className={cn(
              'flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-muted-foreground transition-colors duration-150 ease-out hover:bg-raised focus-visible:ring-[3px] focus-visible:ring-blue/50 focus-visible:outline-none',
              selected === UNCATEGORIZED && 'bg-raised',
            )}
          >
            <span aria-hidden className="grid size-[30px] shrink-0 place-items-center rounded-[9px] bg-[#8e8e9333]">
              <CircleHelp size={15} />
            </span>
            <span className="flex-1">Nezařazeno · {uncategorized.count}</span>
            <span className="tabular-nums">{fczk(uncategorized.amount)}</span>
          </button>
        </li>
      )}
    </ul>
  );
}

interface LineProps {
  line: SpendLine;
  kind: TransactionKind;
  /** category colour for the plan bar while under plan */
  color: string;
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  /** undefined = not expandable; otherwise expanded state */
  chevron?: boolean;
  small?: boolean;
}

function Line({ line, kind, color, active, onClick, icon, chevron, small }: LineProps) {
  const hasPlan = Number.isFinite(line.ratio);
  const over = hasPlan && line.ratio > 1;
  const zero = line.amount === 0;
  const planText = hasPlan ? `plán ${fczk(line.plan)} · ${fpct(line.ratio)}` : 'bez plánu';
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-expanded={chevron}
      onClick={onClick}
      title={planText}
      className={cn(
        'flex w-full items-center gap-3 rounded-xl px-2 text-left transition-colors duration-150 ease-out hover:bg-raised focus-visible:ring-[3px] focus-visible:ring-blue/50 focus-visible:outline-none',
        small ? 'py-1.5' : 'py-2',
        active && 'bg-raised',
      )}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className={cn('flex items-center gap-1', small && 'text-[13px]', zero && 'text-muted-foreground')}>
          <span className="truncate">{line.name}</span>
          {chevron !== undefined && (
            <ChevronRight
              aria-hidden
              className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out', chevron && 'rotate-90')}
            />
          )}
        </span>
        <span className="mt-1 block h-[3px] overflow-hidden rounded-full bg-separator">
          {hasPlan && (
            <span
              className={cn('block h-full rounded-full transition-[width] duration-200 ease-out', over && overBg(kind))}
              style={{ width: `${Math.max(0, Math.min(line.ratio, 1)) * 100}%`, background: over ? undefined : color }}
            />
          )}
        </span>
      </span>
      <span className="text-right">
        <span className={cn('block tabular-nums', small && 'text-[13px]', over && overClass(kind), zero && 'text-muted-foreground')}>
          {fczk(line.amount)}
        </span>
        {!small && hasPlan && <span className="block text-[11px] text-muted-foreground tabular-nums">z {fczk(line.plan)}</span>}
      </span>
    </button>
  );
}
