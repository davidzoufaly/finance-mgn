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

/** One 14 px rounded bar, a segment per top-level category, sized by its share of the period. */
export function StackBar({ lines, categories, kind }: StackBarProps) {
  const segs = lines.filter((l) => l.amount > 0);
  const label = segs.map((l) => `${l.name} ${fpct(l.share)}`).join(', ');
  return (
    <TooltipProvider delayDuration={100}>
      <div
        role="img"
        aria-label={segs.length ? `Podíl kategorií: ${label}` : 'Žádné útraty'}
        className="mx-auto flex h-3.5 max-w-[760px] gap-0.5 overflow-hidden rounded-full bg-raised"
      >
        {segs.map((l) => (
          <Tooltip key={l.id}>
            <TooltipTrigger asChild>
              <div
                className="h-full min-w-1 transition-[flex-grow] duration-200 ease-out hover:brightness-125"
                style={{ flexGrow: l.amount, flexBasis: 0, background: categoryStyle(l.id, categories, kind).color }}
              />
            </TooltipTrigger>
            <TooltipContent sideOffset={6} className="tabular-nums">
              <span className="font-medium">{l.name}</span> · {fczk(l.amount)} · {fpct(l.share)}
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
    </TooltipProvider>
  );
}
