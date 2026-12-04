import { useMemo, useState } from 'react';
import type { Transaction } from '../../../shared/types.ts';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { MONTHS, MONTHS_SHORT } from '@/lib/calc';
import { fczk, fdate } from '@/lib/format';
import { type HeatCell, yearHeat } from '@/lib/heatmap';
import { cn } from '@/lib/utils';

type HeatKind = 'expense' | 'income';

/** Cell fill per level: expenses warm red, incomes green; empty days a quiet grey. */
const FILL: Record<HeatKind, Record<HeatCell['level'], string>> = {
  expense: { 0: 'bg-raised', 1: 'bg-red/25', 2: 'bg-red/45', 3: 'bg-red/70', 4: 'bg-red' },
  income: { 0: 'bg-raised', 1: 'bg-green/25', 2: 'bg-green/45', 3: 'bg-green/70', 4: 'bg-green' },
};
const DAY_LABELS = ['Po', '', 'St', '', 'Pá', '', ''];
const plural = (n: number) => (n === 1 ? 'transakce' : n >= 2 && n <= 4 ? 'transakce' : 'transakcí');

/**
 * GitHub-style year calendar of when money goes out / comes in, plus a strip of 12 month totals.
 * Clicking a day or a month filters the list to that month.
 */
export function YearHeatmap({
  transactions,
  year,
  kind,
  onKindChange,
  month,
  onPickMonth,
}: {
  transactions: readonly Transaction[];
  year: number;
  kind: HeatKind;
  /** set when the page isn't already filtered to one kind */
  onKindChange?: (k: HeatKind) => void;
  month?: number;
  onPickMonth: (m: number | undefined) => void;
}) {
  const heat = useMemo(() => yearHeat(transactions, year, kind), [transactions, year, kind]);
  // month label above the first week that starts in that month
  const monthStarts = heat.weeks.map((w) => {
    const first = w.find((c) => c && c.date.endsWith('-01') ) ?? null;
    return first ? Number(first.date.slice(5, 7)) : null;
  });
  const pick = (m: number) => {
    setDay(null);
    onPickMonth(month === m ? undefined : m);
  };
  // the clicked square stays outlined in blue (like the picked month), until another pick
  const [day, setDay] = useState<string | null>(null);
  const pickDay = (date: string) => {
    const m = Number(date.slice(5, 7));
    if (day === date) {
      setDay(null);
      onPickMonth(undefined);
    } else {
      setDay(date);
      onPickMonth(m);
    }
  };
  const shownDay = day && month === Number(day.slice(5, 7)) ? day : null;

  return (
    <section aria-label="Kalendář transakcí" className="mb-4 rounded-[18px] bg-card px-4 pt-3 pb-3.5">
      <div className="mb-2 flex items-center gap-3">
        <h2 className="text-xs font-medium text-muted-foreground">Kalendář {year}</h2>
        {onKindChange && (
          <Tabs value={kind} onValueChange={(v) => onKindChange(v as HeatKind)}>
            <TabsList className="h-7">
              <TabsTrigger value="expense" className="px-2.5 text-xs">
                Výdaje
              </TabsTrigger>
              <TabsTrigger value="income" className="px-2.5 text-xs">
                Příjmy
              </TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        <span className="ml-auto flex items-center gap-1 text-[10.5px] text-muted-foreground">
          méně
          {([0, 1, 2, 3, 4] as const).map((l) => (
            <span key={l} className={cn('size-[10px] rounded-[3px]', FILL[kind][l])} />
          ))}
          více
        </span>
      </div>

      {/* -m-1 p-1: room for the blue outline of edge squares, which overflow-x-auto would clip */}
      <div className="-m-1 overflow-x-auto p-1">
        {/* weeks share the card's width evenly; squares stay square; labels never widen a column */}
        <div
          className="grid min-w-[640px] grid-flow-col gap-[3px]"
          style={{ gridTemplateRows: 'auto repeat(7, auto)', gridTemplateColumns: `auto repeat(${heat.weeks.length}, minmax(0, 1fr))` }}
        >
          {/* day-of-week labels */}
          <span />
          {DAY_LABELS.map((d, i) => (
            <span key={i} className="flex items-center pr-1.5 text-[9.5px] leading-none text-muted-foreground">
              {d}
            </span>
          ))}
          {heat.weeks.map((w, wi) => (
            <WeekColumn
              key={wi}
              week={w}
              label={monthStarts[wi] ?? null}
              kind={kind}
              month={month}
              day={shownDay}
              onPick={pickDay}
            />
          ))}
        </div>
      </div>

      {/* month strip */}
      <div className="mt-3 grid grid-cols-6 gap-1.5 sm:grid-cols-12">
        {heat.months.map((m) => (
          <button
            key={m.month}
            type="button"
            aria-pressed={month === m.month}
            title={`${MONTHS[m.month - 1]} · ${m.count} ${plural(m.count)} · ${fczk(m.total)}`}
            onClick={() => pick(m.month)}
            className={cn(
              'rounded-lg px-1.5 py-1 text-left transition-[box-shadow] duration-150 ease-out',
              FILL[kind][m.level],
              month === m.month && 'shadow-[0_0_0_2px_var(--color-blue)]',
            )}
          >
            <span className={cn('block text-[10.5px]', m.level >= 3 ? 'text-white/85' : 'text-muted-foreground')}>
              {MONTHS_SHORT[m.month - 1]}
            </span>
            <span className={cn('block text-xs font-medium tabular-nums', m.level >= 3 && 'text-white')}>
              {m.total ? `${Math.round(m.total / 1000).toLocaleString('cs-CZ')} tis.` : '—'}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function WeekColumn({
  week,
  label,
  kind,
  month,
  day,
  onPick,
}: {
  week: (HeatCell | null)[];
  label: number | null;
  kind: HeatKind;
  month?: number;
  day: string | null;
  onPick: (date: string) => void;
}) {
  return (
    <>
      <span className="relative h-3.5">
        {label && (
          <span className="absolute left-0 text-[9.5px] whitespace-nowrap text-muted-foreground">{MONTHS_SHORT[label - 1]}</span>
        )}
      </span>
      {week.map((c, i) =>
        c ? (
          <button
            key={c.date}
            type="button"
            title={`${fdate(c.date)} · ${c.count ? `${c.count} ${plural(c.count)} · ${fczk(c.total)}` : 'nic'}`}
            aria-label={`${fdate(c.date)}: ${fczk(c.total)}`}
            aria-pressed={day === c.date}
            onClick={() => onPick(c.date)}
            className={cn(
              'relative aspect-square w-full rounded-[3px] transition-[opacity,box-shadow] duration-150 ease-out outline-none hover:ring-1 hover:ring-foreground/60 focus-visible:shadow-[0_0_0_2px_var(--color-blue)]',
              FILL[kind][c.level],
              month && Number(c.date.slice(5, 7)) !== month && 'opacity-35',
              day === c.date && 'z-10 shadow-[0_0_0_2px_var(--color-blue)] hover:ring-0',
            )}
          />
        ) : (
          <span key={`x${i}`} className="aspect-square w-full" />
        ),
      )}
    </>
  );
}
