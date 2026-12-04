import { MONTHS, MONTHS_SHORT } from '@/lib/calc';
import { fczk } from '@/lib/format';
import { cn } from '@/lib/utils';

interface MonthBarsProps {
  /** 12 monthly totals, CZK */
  months: number[];
  /** highlighted months (1–12): one month, a quarter's three, or none (Rok) */
  selected: number[];
  onSelect: (month: number) => void;
  /** bar area height in px */
  height?: number;
}

/** Screen Time–style column per month; the selected month glows orange. */
export function MonthBars({ months, selected, onSelect, height = 110 }: MonthBarsProps) {
  const max = Math.max(0, ...months);
  return (
    <div>
      <div className="flex items-end gap-1.5 sm:gap-2" style={{ height }}>
        {months.map((v, i) => {
          const m = i + 1;
          const on = selected.includes(m);
          const h = max > 0 ? (Math.max(v, 0) / max) * 100 : 0;
          return (
            <button
              key={MONTHS[i]}
              type="button"
              aria-label={`${MONTHS[i]}: ${fczk(v)}`}
              aria-pressed={on}
              title={`${MONTHS[i]} · ${fczk(v)}`}
              onClick={() => onSelect(m)}
              className="group flex h-full flex-1 items-end rounded-md focus-visible:ring-[3px] focus-visible:ring-blue/50 focus-visible:outline-none"
            >
              <span
                className={cn(
                  'block w-full rounded-t-[6px] rounded-b-[3px] transition-[height,background-color] duration-200 ease-out',
                  on ? 'bg-linear-to-b from-orange to-[#ff6b0a]' : 'bg-separator group-hover:bg-[#48484a]',
                )}
                style={{ height: `max(${h}%, 3px)` }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-1.5 sm:gap-2">
        {MONTHS_SHORT.map((s, i) => (
          <span
            key={s}
            className={cn('flex-1 text-center text-[10.5px]', selected.includes(i + 1) ? 'text-orange' : 'text-[#6e6e73]')}
          >
            {s.toLowerCase()}
          </span>
        ))}
      </div>
    </div>
  );
}
