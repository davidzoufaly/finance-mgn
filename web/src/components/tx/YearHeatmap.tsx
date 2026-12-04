import { type CSSProperties, useMemo, useState } from 'react';
import type { Transaction } from '../../../shared/types.ts';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { MONTHS, MONTHS_SHORT } from '@/lib/calc';
import { fczk, fdate } from '@/lib/format';
import { type HeatCell, yearHeat } from '@/lib/heatmap';
import { cn } from '@/lib/utils';

export type HeatKind = 'expense' | 'income' | 'both';
type Level = HeatCell['level'];

const STRENGTH: Record<Level, number> = { 0: 0, 1: 25, 2: 45, 3: 70, 4: 100 };
/** Expenses red, incomes green; level 0 is the quiet grey of an empty day. */
const tone = (k: 'expense' | 'income', l: Level) =>
  l === 0
    ? 'var(--color-raised)'
    : `color-mix(in oklab, var(--color-${k === 'expense' ? 'red' : 'green'}) ${STRENGTH[l]}%, var(--color-raised))`;
/** One colour, or (both) a diagonal split: incomes top-left, expenses bottom-right. */
const fill = (kind: HeatKind, inc: Level, exp: Level): CSSProperties =>
  kind === 'both'
    ? { background: `linear-gradient(135deg, ${tone('income', inc)} 0 50%, ${tone('expense', exp)} 50% 100%)` }
    : { background: tone(kind, kind === 'income' ? inc : exp) };

const DAY_LABELS = ['Po', '', 'St', '', 'Pá', '', ''];
const plural = (n: number) => (n === 1 ? 'transakce' : n >= 2 && n <= 4 ? 'transakce' : 'transakcí');
const thousands = (v: number) => `${Math.round(v / 1000).toLocaleString('cs-CZ')} tis.`;

/**
 * GitHub-style year calendar of when money goes out / comes in, plus a strip of 12 month totals.
 * "Obojí" splits every square and month diagonally into incomes and expenses.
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
  const exp = useMemo(() => yearHeat(transactions, year, 'expense'), [transactions, year]);
  const inc = useMemo(() => yearHeat(transactions, year, 'income'), [transactions, year]);
  const incByDate = useMemo(() => new Map(inc.weeks.flat().flatMap((c) => (c ? [[c.date, c] as const] : []))), [inc]);

  // month label above the first week that holds the 1st of that month
  const monthStarts = exp.weeks.map((w) => {
    const first = w.find((c) => c?.date.endsWith('-01'));
    return first ? Number(first.date.slice(5, 7)) : null;
  });

  // the clicked square stays outlined in blue (like the picked month), until another pick
  const [day, setDay] = useState<string | null>(null);
  const pick = (m: number) => {
    setDay(null);
    onPickMonth(month === m ? undefined : m);
  };
  const pickDay = (date: string) => {
    if (day === date) {
      setDay(null);
      onPickMonth(undefined);
    } else {
      setDay(date);
      onPickMonth(Number(date.slice(5, 7)));
    }
  };
  const shownDay = day && month === Number(day.slice(5, 7)) ? day : null;

  return (
    <section aria-label="Kalendář transakcí" className="mb-4 rounded-[18px] bg-card px-4 pt-3 pb-3.5">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h2 className="text-xs font-medium text-muted-foreground">Kalendář {year}</h2>
        {onKindChange && (
          <Tabs value={kind} onValueChange={(v) => onKindChange(v as HeatKind)}>
            <TabsList className="h-7">
              <TabsTrigger value="both" className="px-2.5 text-xs">
                Obojí
              </TabsTrigger>
              <TabsTrigger value="expense" className="px-2.5 text-xs">
                Výdaje
              </TabsTrigger>
              <TabsTrigger value="income" className="px-2.5 text-xs">
                Příjmy
              </TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        <span className="ml-auto flex items-center gap-3 text-[10.5px] text-muted-foreground">
          {kind === 'both' && (
            <span className="flex items-center gap-2">
              <span className="flex items-center gap-1">
                <span className="size-[10px] rounded-[3px]" style={fill('both', 4, 0)} />
                příjmy
              </span>
              <span className="flex items-center gap-1">
                <span className="size-[10px] rounded-[3px]" style={fill('both', 0, 4)} />
                výdaje
              </span>
            </span>
          )}
          <span className="flex items-center gap-1">
            méně
            {([0, 1, 2, 3, 4] as const).map((l) => (
              <span key={l} className="size-[10px] rounded-[3px]" style={fill(kind, l, l)} />
            ))}
            více
          </span>
        </span>
      </div>

      {/* -m-1 p-1: room for the blue outline of edge squares, which overflow-x-auto would clip */}
      <div className="-m-1 overflow-x-auto p-1">
        {/* weeks share the card's width evenly; squares stay square; labels never widen a column */}
        <div
          className="grid min-w-[640px] grid-flow-col gap-[3px]"
          style={{ gridTemplateRows: 'auto repeat(7, auto)', gridTemplateColumns: `auto repeat(${exp.weeks.length}, minmax(0, 1fr))` }}
        >
          <span />
          {DAY_LABELS.map((d, i) => (
            <span key={i} className="flex items-center pr-1.5 text-[9.5px] leading-none text-muted-foreground">
              {d}
            </span>
          ))}
          {exp.weeks.map((w, wi) => (
            <WeekColumn
              key={wi}
              week={w}
              incomeOf={(date) => incByDate.get(date)}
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
        {exp.months.map((e, i) => {
          const n = inc.months[i]!;
          const solid = kind === 'both' ? 0 : kind === 'income' ? n.level : e.level;
          const lines =
            kind === 'both'
              ? [n.total ? `+${thousands(n.total)}` : '—', e.total ? `−${thousands(e.total)}` : '—']
              : [(kind === 'income' ? n : e).total ? thousands((kind === 'income' ? n : e).total) : '—'];
          return (
            <button
              key={e.month}
              type="button"
              aria-pressed={month === e.month}
              title={`${MONTHS[e.month - 1]} · příjmy ${fczk(n.total)} · výdaje ${fczk(e.total)}`}
              onClick={() => pick(e.month)}
              className={cn(
                'rounded-lg px-1.5 py-1 text-left transition-[box-shadow] duration-150 ease-out',
                month === e.month && 'shadow-[0_0_0_2px_var(--color-blue)]',
              )}
              style={fill(kind, n.level, e.level)}
            >
              <span
                className={cn(
                  'block text-[10.5px]',
                  kind === 'both' ? 'text-white/90 [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]' : solid >= 3 ? 'text-white/85' : 'text-muted-foreground',
                )}
              >
                {MONTHS_SHORT[e.month - 1]}
              </span>
              {lines.map((l, li) => (
                <span
                  key={li}
                  className={cn(
                    'block text-xs font-medium tabular-nums',
                    kind === 'both' ? 'text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]' : solid >= 3 && 'text-white',
                  )}
                >
                  {l}
                </span>
              ))}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function WeekColumn({
  week,
  incomeOf,
  label,
  kind,
  month,
  day,
  onPick,
}: {
  /** the expense heat's week; the income cell of a day comes from `incomeOf` */
  week: (HeatCell | null)[];
  incomeOf: (date: string) => HeatCell | undefined;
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
      {week.map((c, i) => {
        if (!c) return <span key={`x${i}`} className="aspect-square w-full" />;
        const n = incomeOf(c.date);
        const parts = [
          kind !== 'expense' && n?.count ? `příjmy ${fczk(n.total)} (${n.count} ${plural(n.count)})` : '',
          kind !== 'income' && c.count ? `výdaje ${fczk(c.total)} (${c.count} ${plural(c.count)})` : '',
        ].filter(Boolean);
        return (
          <button
            key={c.date}
            type="button"
            title={`${fdate(c.date)} · ${parts.length ? parts.join(' · ') : 'nic'}`}
            aria-label={`${fdate(c.date)}: ${parts.join(', ') || 'nic'}`}
            aria-pressed={day === c.date}
            onClick={() => onPick(c.date)}
            className={cn(
              'relative aspect-square w-full rounded-[3px] transition-[opacity,box-shadow] duration-150 ease-out outline-none hover:ring-1 hover:ring-foreground/60 focus-visible:shadow-[0_0_0_2px_var(--color-blue)]',
              month && Number(c.date.slice(5, 7)) !== month && 'opacity-35',
              day === c.date && 'z-10 shadow-[0_0_0_2px_var(--color-blue)] hover:ring-0',
            )}
            style={fill(kind, n?.level ?? 0, c.level)}
          />
        );
      })}
    </>
  );
}
