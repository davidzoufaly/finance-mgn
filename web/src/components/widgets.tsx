import { Link } from '@tanstack/react-router';
import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { InlineField } from '@/components/tx/InlineField';
import { Hint } from '@/components/ui/hint';
import { DASH, fpct } from '@/lib/format';
import { parseNumber } from '@/lib/txEdit';
import { cn } from '@/lib/utils';

export function ErrorBox({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <div className="mx-auto mt-6 max-w-xl rounded-[18px] bg-red/12 p-4 text-sm">
      <p className="font-semibold text-red">Něco se pokazilo</p>
      <p className="mt-1 text-foreground">{msg}</p>
      <p className="mt-2 text-muted-foreground">
        Běží API? Spusť <code>npm run dev</code> ve složce <code>web</code>.
      </p>
    </div>
  );
}

/** A Wallet card with a title row (and an optional note or action on the right). */
export function Panel({
  title,
  aside,
  className,
  onHeaderClick,
  collapsed = false,
  heading: H = 'h2',
  children,
}: {
  title: ReactNode;
  /** the title's heading level: h3 for a panel inside a page section */
  heading?: 'h2' | 'h3';
  aside?: ReactNode;
  className?: string;
  /** a click anywhere on the header (its whole top strip) does this, e.g. opens a collapsed panel; keep a
   *  button in the title for the keyboard */
  onHeaderClick?: () => void;
  /** only the header shows (a closed panel): as much room under the title as above it */
  collapsed?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={cn('min-w-0 rounded-[18px] bg-card px-4 pt-3.5 pb-2', collapsed && 'pb-0', className)}>
      <div
        onClick={onHeaderClick}
        className={cn(
          'mb-1 flex items-baseline justify-between gap-4',
          // clickable: the header takes the panel's top padding too, so the whole top strip is the target
          onHeaderClick && '-mx-4 -mt-3.5 mb-0 cursor-pointer rounded-t-[18px] px-4 pt-3.5 pb-2',
          collapsed && 'mb-0 rounded-b-[18px] pb-3.5',
        )}
      >
        <H className="text-[15px] font-semibold">{title}</H>
        {aside && <div className="text-xs text-muted-foreground">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export type Tone = 'good' | 'bad' | 'neutral';

const toneText: Record<Tone, string> = { good: 'text-green', bad: 'text-red', neutral: 'text-foreground' };

/** For spending, >100 % is bad; for income/growth, >100 % is good. */
export const ratioTone = (r: number, higherIsBetter: boolean): Tone => {
  if (!Number.isFinite(r)) return 'neutral';
  if (r > 1) return higherIsBetter ? 'good' : 'bad';
  return higherIsBetter ? 'bad' : 'good';
};

export function Pct({
  value,
  higherIsBetter,
  className = '',
}: { value: number; higherIsBetter?: boolean; className?: string }) {
  const tone = higherIsBetter === undefined ? 'neutral' : ratioTone(value, higherIsBetter);
  return <span className={`${toneText[tone]} ${className}`}>{fpct(value)}</span>;
}

export interface Kpi {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  /** colours the whole cell, like the sheet's conditional formatting */
  tone?: Tone;
  /** click-through to the expenses plan table: a category id to jump to, or true for the table itself */
  expensesRow?: string | true;
}

function KpiTile({ c }: { c: Kpi }) {
  const body = (
    <>
      <div className="flex items-start gap-1 text-[11px] leading-tight text-muted-foreground">
        <span className="flex-1">{c.label}</span>
        {c.expensesRow && (
          <ArrowUpRight aria-hidden className="size-3.5 shrink-0 opacity-60 group-hover:opacity-100" />
        )}
      </div>
      <div className="min-w-0">
        <div
          className={`truncate text-[19px] leading-snug font-semibold tabular-nums ${toneText[c.tone ?? 'neutral']}`}
        >
          {c.value}
        </div>
        {c.sub && <div className="truncate text-[11px] text-muted-foreground tabular-nums">{c.sub}</div>}
      </div>
    </>
  );
  const cls = 'flex min-w-0 flex-col justify-between gap-1 rounded-[14px] bg-card px-3 py-2.5';
  if (!c.expensesRow) return <div className={cls}>{body}</div>;
  // the hint names the category in full (the tile truncates it) and says where the click goes
  const full = typeof c.value === 'string' && c.value !== DASH ? c.value : undefined;
  return (
    <Hint
      title={full}
      content={<span className={full ? 'text-muted-foreground' : undefined}>Otevřít ve Výdajích</span>}
    >
      <Link
        to="/vydaje"
        search={(prev) => ({ ...prev, tab: 'plan', row: c.expensesRow === true ? undefined : c.expensesRow })}
        className={cn(
          cls,
          'group transition-colors duration-150 hover:bg-raised focus-visible:ring-[3px] focus-visible:ring-blue/50 focus-visible:outline-none',
        )}
      >
        {body}
      </Link>
    </Hint>
  );
}

/** A group of KPI tiles (Wallet cards). Tiles wrap to fit; spacer cells (`null`) are dropped. */
/**
 * A section's KPI cards. On a wide screen in two even rows (half the cards in each), so the cards are wide
 * enough for their labels to stay on one line; narrower: four, then two to a row.
 */
export function KpiStrip({
  cells,
  fill = false,
}: {
  cells: (Kpi | null)[];
  /** as many cards to a row as fit (Majetek: its two strips line up column by column) instead of two rows */
  fill?: boolean;
}) {
  const shown = cells.filter((c): c is Kpi => c !== null);
  const perRow = Math.max(1, Math.ceil(shown.length / 2));
  if (fill)
    return (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
        {shown.map((c) => (
          <KpiTile key={c.label} c={c} />
        ))}
      </div>
    );
  return (
    <div
      className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-[repeat(var(--kpi-cols),minmax(0,1fr))]"
      style={{ ['--kpi-cols' as string]: perRow }}
    >
      {shown.map((c) => (
        <KpiTile key={c.label} c={c} />
      ))}
    </div>
  );
}

/**
 * The small KPI row, drawn like Majetek's milestone row: label and note on the left, the value on
 * the right; the cards share the full width whatever their count.
 */
export function SmallKpis({ cells }: { cells: (Kpi | null)[] }) {
  const shown = cells.filter((c): c is Kpi => c !== null);
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
      {shown.map((c) => (
        <div key={c.label} className="flex items-baseline gap-2 rounded-[14px] bg-card px-3 py-2">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[11px] text-muted-foreground">{c.label}</span>
            <span className="block truncate text-[11px] text-muted-foreground tabular-nums">{c.sub}</span>
          </span>
          <span
            className={`shrink-0 text-[16px] font-semibold tabular-nums ${toneText[c.tone ?? 'neutral']}`}
          >
            {c.value}
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * The page's headline number, centred and big (Přehled's net worth, Majetek's total, Portfolio's value):
 * a small label above, the number, then optional lines under it (`children`).
 */
export function Hero({ label, value, children }: { label: ReactNode; value: ReactNode; children?: ReactNode }) {
  return (
    <section className="mb-6 text-center">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p className="my-1 text-[46px] leading-tight font-bold tracking-[-0.04em] tabular-nums">{value}</p>
      {children}
    </section>
  );
}

/** A large key-number card (same look as the overview's key cards). */
export function Tile({
  label,
  value,
  sub,
  tone = 'neutral',
  clip = true,
  fill,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  /** cut an overlong value with "…"; off for values holding a chart, whose tooltip must not be clipped */
  clip?: boolean;
  /** in a row of taller tiles: let the value or the sub take the spare height (a column, centred / ending at the bottom) */
  fill?: 'value' | 'sub';
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-[18px] bg-card p-4">
      <div className="truncate text-xs text-muted-foreground">{label}</div>
      <div
        className={cn(
          'text-[25px] leading-tight font-bold tracking-[-0.02em] tabular-nums',
          clip && 'truncate',
          fill === 'value' && 'flex flex-1 flex-col justify-center',
          toneText[tone],
        )}
      >
        {value}
      </div>
      {sub && (
        <div
          className={cn(
            'truncate text-xs text-muted-foreground tabular-nums',
            fill === 'sub' && 'flex flex-1 flex-col',
          )}
        >
          {sub}
        </div>
      )}
    </div>
  );
}

export function Stat({
  label,
  value,
  sub,
  tone = 'neutral',
  big,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  big?: boolean;
}) {
  return (
    <div className="min-w-0">
      <div className="truncate text-xs text-muted-foreground">{label}</div>
      <div className={`${big ? 'text-[22px]' : 'text-[19px]'} font-semibold tabular-nums ${toneText[tone]}`}>
        {value}
      </div>
      {sub && <div className="text-[11px] text-muted-foreground tabular-nums">{sub}</div>}
    </div>
  );
}

/** The value as the user types it back: up to 3 decimals, Czech comma. */
const draftOf = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', ',');

/**
 * Number that turns into an input on click (same look and keys as InlineField): Enter/blur save,
 * Esc cancels. Accepts Czech decimals (`1,5`), 0 and negatives.
 */
export function EditableNumber({
  value,
  onSave,
  format,
  className = '',
  label,
}: {
  value: number;
  onSave: (n: number) => void;
  format: (n: number) => string;
  className?: string;
  label: string;
}) {
  const shown = format(value) || DASH;
  return (
    <InlineField
      type="amount"
      tabbable
      label={label}
      buttonLabel={`${label}: ${shown}, upravit`}
      value={draftOf(value)}
      display={
        <span className="underline decoration-muted-foreground/40 decoration-dotted underline-offset-4 tabular-nums">
          {shown}
        </span>
      }
      onCommit={(raw) => {
        const n = parseNumber(raw);
        if (n === null) return 'Neplatné číslo.';
        if (n !== value) onSave(n);
        return null;
      }}
      className={cn('text-right', className)}
    />
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-[18px] bg-card px-4 py-8 text-center text-sm">
      <p className="text-foreground">{title}</p>
      {children && <div className="mt-1 text-muted-foreground">{children}</div>}
    </div>
  );
}
