import type { Category, TransactionKind } from '../../../shared/types';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { categoryStyle } from '@/lib/categoryStyle';
import { fczk, fpct } from '@/lib/format';
import type { SpendLine } from '@/lib/spending';

interface StackBarProps {
  lines: SpendLine[];
  categories: Category[];
  kind: TransactionKind;
}

/**
 * One rounded bar, a segment per top-level category, sized by its share of the period. Segments
 * that are wide enough carry the category icon, the widest also their share in %.
 */
export function StackBar({ lines, categories, kind }: StackBarProps) {
  const segs = lines.filter((l) => l.amount > 0);
  const label = segs.map((l) => `${l.name} ${fpct(l.share)}`).join(', ');
  return (
    <TooltipProvider delayDuration={100}>
      <div
        role="img"
        aria-label={segs.length ? `Podíl kategorií: ${label}` : 'Žádné útraty'}
        className="flex h-5 gap-0.5 overflow-hidden rounded-full bg-raised"
      >
        {segs.map((l) => {
          const { color, icon: Icon } = categoryStyle(l.id, categories, kind);
          return (
            <Tooltip key={l.id}>
              <TooltipTrigger asChild>
                <div
                  className="flex h-full min-w-1 items-center justify-center gap-1 overflow-hidden text-[10.5px] font-semibold text-black/70 transition-[flex-grow] duration-200 ease-out hover:brightness-125"
                  style={{ flexGrow: l.amount, flexBasis: 0, background: color }}
                >
                  {l.share >= 0.03 && <Icon aria-hidden className="size-3 shrink-0" strokeWidth={2.4} />}
                  {l.share >= 0.1 && <span className="tabular-nums">{Math.round(l.share * 100)} %</span>}
                </div>
              </TooltipTrigger>
              <TooltipContent sideOffset={6} className="tabular-nums">
                <span className="font-medium">{l.name}</span> · {fczk(l.amount)} · {fpct(l.share)}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </TooltipProvider>
  );
}
