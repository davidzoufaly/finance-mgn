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

  // tiles flow left to right; the sub-categories of the open parent get their own row underneath
  const openParent = shown.find((l) => l.children.length > 0 && expanded.has(l.id));
  const tile =
    'flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors duration-150 ease-out hover:bg-raised focus-visible:ring-[3px] focus-visible:ring-blue/50 focus-visible:outline-none';

  return (
    <div>
      <ul className="grid grid-cols-1 gap-x-2 gap-y-0.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {shown.length === 0 && (
          <li className="col-span-full px-2 py-3 text-sm text-muted-foreground">V tomto období zatím nic.</li>
        )}
        {shown.map((l) => (
          <li key={l.id}>
            <Line
              line={l}
              kind={kind}
              color={categoryStyle(l.id, categories, kind).color}
              active={selected === l.id}
              onClick={() =>
                l.children.length
                  ? (setExpanded(new Set(openParent?.id === l.id ? [] : [l.id])), toggle(l.id))
                  : toggle(l.id)
              }
              icon={<CategoryIcon categoryId={l.id} kind={kind} categories={categories} size={26} />}
              chevron={l.children.length > 0 ? openParent?.id === l.id : undefined}
            />
          </li>
        ))}
        {uncategorized.count > 0 && (
          <li>
            <button
              type="button"
              aria-pressed={selected === UNCATEGORIZED}
              onClick={() => toggle(UNCATEGORIZED)}
              className={cn(tile, 'text-muted-foreground', selected === UNCATEGORIZED && 'bg-raised')}
            >
              <span aria-hidden className="grid size-[26px] shrink-0 place-items-center rounded-[8px] bg-muted-foreground/20">
                <CircleHelp size={14} />
              </span>
              <span className="min-w-0 flex-1 truncate">Nezařazeno · {uncategorized.count}</span>
              <span className="tabular-nums">{fczk(uncategorized.amount)}</span>
            </button>
          </li>
        )}
        {(hidden > 0 || showAll) && (
          <li className="flex items-center">
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="rounded-xl px-2 py-1.5 text-xs text-muted-foreground transition-colors duration-150 ease-out hover:bg-raised hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-blue/50 focus-visible:outline-none"
            >
              {showAll ? 'Skrýt prázdné kategorie' : `Zobrazit vše (${hidden} bez pohybu)`}
            </button>
          </li>
        )}
      </ul>

      {openParent && (
        <div className="mt-1.5 rounded-xl bg-background/40 p-1.5">
          <p className="px-2 pb-1 text-[11px] text-muted-foreground">{openParent.name}</p>
          <ul className="grid grid-cols-1 gap-x-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {openParent.children.filter(visible).map((c) => (
              <li key={c.id}>
                <Line
                  line={c}
                  kind={kind}
                  color={categoryStyle(openParent.id, categories, kind).color}
                  active={selected === c.id}
                  onClick={() => toggle(c.id)}
                  small
                  icon={
                    <span
                      aria-hidden
                      className="size-2 shrink-0 rounded-full"
                      style={{ background: categoryStyle(openParent.id, categories, kind).color }}
                    />
                  }
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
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
        'py-1.5',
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
        {!small && hasPlan && <span className="block text-[10.5px] leading-tight text-muted-foreground tabular-nums">z {fczk(line.plan)}</span>}
      </span>
    </button>
  );
}
