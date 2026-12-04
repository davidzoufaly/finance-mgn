import { type CSSProperties, useMemo, useRef, useState } from 'react';
import type { Transaction } from '../../../shared/types.ts';
import { MONTHS, MONTHS_SHORT } from '@/lib/calc';
import { fczk, fdate } from '@/lib/format';
import { type HeatCell, yearHeat } from '@/lib/heatmap';
import { cn } from '@/lib/utils';

export type HeatKind = 'expense' | 'income' | 'investment' | 'both';
type Level = HeatCell['level'];

const STRENGTH: Record<Level, number> = { 0: 0, 1: 25, 2: 45, 3: 70, 4: 100 };
/** Expenses red, incomes green, investments purple (blue is the pick outline); level 0 is the quiet grey of an empty day. */
const HUE = { expense: 'red', income: 'green', investment: 'purple' } as const;
const tone = (k: keyof typeof HUE, l: Level) =>
  l === 0 ? 'var(--color-raised)' : `color-mix(in oklab, var(--color-${HUE[k]}) ${STRENGTH[l]}%, var(--color-raised))`;
/** One colour, or (both) a diagonal split: incomes top-left, expenses bottom-right. */
const fill = (kind: HeatKind, inc: Level, exp: Level): CSSProperties =>
  kind === 'both'
    ? { background: `linear-gradient(135deg, ${tone('income', inc)} 0 50%, ${tone('expense', exp)} 50% 100%)` }
    : { background: tone(kind, kind === 'income' ? inc : exp) };

const DAY_LABELS = ['Po', '', 'St', '', 'Pá', '', ''];

/** Hover box drawn like the charts' tooltip (.ts-chart-tooltip): title, then swatch · label · value rows. */
interface TipRow {
  label: string;
  value: string;
  color: string;
}
interface TipState {
  title: string;
  rows: TipRow[];
  left: number;
  top: number;
  /** opens to the left of the square when there's no room on the right */
  flip: boolean;
}
const TIP_WIDTH = 210;

function HeatTip({ tip }: { tip: TipState }) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-20 rounded-[10px] border border-separator bg-raised px-[0.55rem] py-[0.4rem] text-[10.5px] leading-[1.3] font-medium whitespace-nowrap text-foreground shadow-[0_6px_24px_rgb(0_0_0/0.14)]"
      style={{ left: tip.left, top: tip.top, transform: `translate(${tip.flip ? '-100%' : '0'}, -50%)` }}
    >
      <div className="mb-[0.3rem] font-[650]">{tip.title}</div>
      {tip.rows.length === 0 ? (
        <div className="text-muted-foreground">žádné transakce</div>
      ) : (
        tip.rows.map((r) => (
          <div key={r.label} className="grid grid-cols-[0.55rem_minmax(0,1fr)_auto] items-center gap-x-[0.4rem]">
            <span className="size-[0.55rem] rounded-[0.15rem] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]" style={{ background: r.color }} />
            <span>{r.label}</span>
            <span className="pl-3 text-right tabular-nums">{r.value}</span>
          </div>
        ))
      )}
    </div>
  );
}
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
  month,
  onPickMonth,
  onPickDay,
}: {
  transactions: readonly Transaction[];
  year: number;
  kind: HeatKind;
  month?: number;
  onPickMonth: (m: number | undefined) => void;
  /** a day square was picked (not un-picked) */
  onPickDay?: (date: string) => void;
}) {
  // the single-colour heat: expenses, or investments when that's the filter (incomes have their own below)
  const exp = useMemo(
    () => yearHeat(transactions, year, kind === 'investment' ? 'investment' : 'expense'),
    [transactions, year, kind],
  );
  const inc = useMemo(() => yearHeat(transactions, year, 'income'), [transactions, year]);
  const incByDate = useMemo(() => new Map(inc.weeks.flat().flatMap((c) => (c ? [[c.date, c] as const] : []))), [inc]);
  // "Vše": investments are a purple dot on their days (and a line in the month strip), not a third colour
  const inv = useMemo(() => (kind === 'both' ? yearHeat(transactions, year, 'investment') : null), [transactions, year, kind]);
  const invByDate = useMemo(
    () => new Map((inv?.weeks.flat() ?? []).flatMap((c) => (c?.count ? [[c.date, c] as const] : []))),
    [inv],
  );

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
      onPickDay?.(date);
    }
  };
  const shownDay = day && month === Number(day.slice(5, 7)) ? day : null;

  // hover/focus tooltip, positioned inside the card next to the hovered square or month
  const cardRef = useRef<HTMLElement>(null);
  const [tip, setTip] = useState<TipState | null>(null);
  /** rows for one day or month: incomes `n`, the single-colour heat `e` (expenses or investments), "Vše" investments `v` */
  const rowsOf = (n?: { total: number }, e?: { total: number }, v?: { total: number }): TipRow[] =>
    [
      (kind === 'income' || kind === 'both') && n?.total ? { label: 'Příjmy', value: fczk(n.total), color: 'var(--color-green)' } : null,
      kind === 'expense' || kind === 'both'
        ? e?.total
          ? { label: 'Výdaje', value: fczk(e.total), color: 'var(--color-red)' }
          : null
        : kind === 'investment' && e?.total
          ? { label: 'Investice', value: fczk(e.total), color: 'var(--color-purple)' }
          : null,
      v?.total ? { label: 'Investice', value: fczk(v.total), color: 'var(--color-purple)' } : null,
    ].filter((r): r is TipRow => r !== null);
  const showTip = (el: HTMLElement, title: string, rows: TipRow[]) => {
    const card = cardRef.current?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (!card) return;
    const flip = r.right + 10 + TIP_WIDTH > card.right;
    setTip({
      title,
      rows,
      left: (flip ? r.left - 10 : r.right + 10) - card.left,
      top: r.top + r.height / 2 - card.top,
      flip,
    });
  };
  const hideTip = () => setTip(null);

  return (
    <section ref={cardRef} aria-label="Kalendář transakcí" className="relative mb-4 rounded-[18px] bg-card px-4 pt-3 pb-3.5">
      {tip && <HeatTip tip={tip} />}
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h2 className="text-xs font-medium text-muted-foreground">Kalendář {year}</h2>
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
              <span className="flex items-center gap-1">
                <span className="size-[6px] rounded-full bg-purple" />
                investice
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
              investmentOf={(date) => invByDate.get(date)}
              label={monthStarts[wi] ?? null}
              kind={kind}
              month={month}
              day={shownDay}
              onPick={pickDay}
              onHover={(el, date, n, e, v) => showTip(el, fdate(date), rowsOf(n, e, v))}
              onLeave={hideTip}
            />
          ))}
        </div>
      </div>

      {/* month strip */}
      <div className="mt-3 grid grid-cols-6 gap-1.5 sm:grid-cols-12">
        {exp.months.map((e, i) => {
          const n = inc.months[i]!;
          const v = inv?.months[i];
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
              aria-label={`${MONTHS[e.month - 1]}: ${rowsOf(n, e, v).map((r) => `${r.label.toLowerCase()} ${r.value}`).join(', ') || 'nic'}`}
              onMouseEnter={(ev) => showTip(ev.currentTarget, MONTHS[e.month - 1]!, rowsOf(n, e, v))}
              onFocus={(ev) => showTip(ev.currentTarget, MONTHS[e.month - 1]!, rowsOf(n, e, v))}
              onMouseLeave={hideTip}
              onBlur={hideTip}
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
              {v?.total ? (
                <span className="flex items-center gap-1 text-xs font-medium text-white tabular-nums [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]">
                  <span aria-hidden className="size-[6px] shrink-0 rounded-full bg-purple" />
                  {thousands(v.total)}
                </span>
              ) : null}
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
  investmentOf,
  label,
  kind,
  month,
  day,
  onPick,
  onHover,
  onLeave,
}: {
  /** the expense heat's week; the income cell of a day comes from `incomeOf` */
  week: (HeatCell | null)[];
  incomeOf: (date: string) => HeatCell | undefined;
  /** "Vše": a day's investments, shown as a dot */
  investmentOf?: (date: string) => HeatCell | undefined;
  label: number | null;
  kind: HeatKind;
  month?: number;
  day: string | null;
  onPick: (date: string) => void;
  onHover: (el: HTMLElement, date: string, n?: HeatCell, e?: HeatCell, v?: HeatCell) => void;
  onLeave: () => void;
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
        const v = investmentOf?.(c.date);
        const parts = [
          (kind === 'income' || kind === 'both') && n?.count ? `příjmy ${fczk(n.total)} (${n.count} ${plural(n.count)})` : '',
          kind !== 'income' && c.count
            ? `${kind === 'investment' ? 'investice' : 'výdaje'} ${fczk(c.total)} (${c.count} ${plural(c.count)})`
            : '',
          v ? `investice ${fczk(v.total)} (${v.count} ${plural(v.count)})` : '',
        ].filter(Boolean);
        return (
          <button
            key={c.date}
            type="button"
            onMouseEnter={(ev) => onHover(ev.currentTarget, c.date, n, c, v)}
            onFocus={(ev) => onHover(ev.currentTarget, c.date, n, c, v)}
            onMouseLeave={onLeave}
            onBlur={onLeave}
            aria-label={`${fdate(c.date)}: ${parts.join(', ') || 'nic'}`}
            aria-pressed={day === c.date}
            onClick={() => onPick(c.date)}
            className={cn(
              'relative aspect-square w-full rounded-[3px] transition-[opacity,box-shadow] duration-150 ease-out outline-none hover:ring-1 hover:ring-foreground/60 focus-visible:shadow-[0_0_0_2px_var(--color-blue)]',
              month && Number(c.date.slice(5, 7)) !== month && 'opacity-35',
              day === c.date && 'z-10 shadow-[0_0_0_2px_var(--color-blue)] hover:ring-0',
            )}
            style={fill(kind, n?.level ?? 0, c.level)}
          >
            {v && (
              <span
                aria-hidden
                className="absolute top-1/2 left-1/2 size-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-purple shadow-[0_0_0_1.5px_var(--color-card)]"
              />
            )}
          </button>
        );
      })}
    </>
  );
}
