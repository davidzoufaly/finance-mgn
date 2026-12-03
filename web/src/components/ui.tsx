import { type ReactNode, useEffect, useRef, useState } from 'react';
import { DASH, fpct } from '../lib/format';

export function ErrorBox({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <div className="mx-auto max-w-xl border border-clay bg-clay-soft p-4 text-xs">
      <p className="font-bold text-clay">Něco se pokazilo</p>
      <p className="mt-1 text-ink-2">{msg}</p>
      <p className="mt-2 text-ink-3">
        Běží API? Spusť <code>npm run dev</code> ve složce <code>web</code>.
      </p>
    </div>
  );
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-base font-bold">{title}</h1>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-1 flex items-baseline justify-between gap-4 border-b border-rule pb-0.5">
      <h2 className="text-xs font-bold">{children}</h2>
      {aside && <div className="text-[10px] text-ink-3">{aside}</div>}
    </div>
  );
}

export type Tone = 'good' | 'bad' | 'neutral';

const toneText: Record<Tone, string> = { good: 'text-moss', bad: 'text-clay', neutral: 'text-ink' };
const toneCell: Record<Tone, string> = { good: 'bg-moss-soft', bad: 'bg-clay-soft', neutral: '' };

/** For spending, >100 % is bad; for income/growth, >100 % is good. */
export const ratioTone = (r: number, higherIsBetter: boolean): Tone => {
  if (!Number.isFinite(r)) return 'neutral';
  if (r > 1) return higherIsBetter ? 'good' : 'bad';
  return higherIsBetter ? 'bad' : 'good';
};

export function Pct({ value, higherIsBetter, className = '' }: { value: number; higherIsBetter?: boolean; className?: string }) {
  const tone = higherIsBetter === undefined ? 'neutral' : ratioTone(value, higherIsBetter);
  return <span className={`${toneText[tone]} ${className}`}>{fpct(value)}</span>;
}

export interface Kpi {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  /** colours the whole cell, like the sheet's conditional formatting */
  tone?: Tone;
}

/** One sheet "block": a row of bold header cells over a row of values. */
export function KpiStrip({ cells, cols }: { cells: (Kpi | null)[]; cols?: number }) {
  return (
    <div
      className="grid border-t border-l border-rule"
      style={{ gridTemplateColumns: `repeat(${cols ?? cells.length}, minmax(4.75rem, 1fr))` }}
    >
      {cells.map((c, i) =>
        c ? (
          <div key={c.label} className="flex flex-col border-r border-b border-rule">
            <div className="flex min-h-[3.2em] items-end bg-paper-2 px-1 py-0.5 text-[10px] leading-tight font-bold text-ink-2">
              {c.label}
            </div>
            <div className={`flex flex-1 flex-col justify-end px-1 py-0.5 text-xs tabular-nums ${toneCell[c.tone ?? 'neutral']}`}>
              <span className="truncate" title={typeof c.value === 'string' ? c.value : undefined}>
                {c.value}
              </span>
              {c.sub && <span className="truncate text-[10px] text-ink-3">{c.sub}</span>}
            </div>
          </div>
        ) : (
          // biome-ignore lint: spacer cell
          <div key={`gap-${i}`} className="border-r border-b border-rule" />
        ),
      )}
    </div>
  );
}

export function Stat({ label, value, sub, tone = 'neutral' }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; big?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="eyebrow truncate">{label}</div>
      <div className={`text-base font-medium tabular-nums ${toneText[tone]}`}>{value}</div>
      {sub && <div className="text-[10px] text-ink-3">{sub}</div>}
    </div>
  );
}

/** Number that turns into an input on click. Commits on Enter/blur, Esc cancels. */
export function EditableNumber({
  value,
  onSave,
  format,
  step = 0.1,
  className = '',
  label,
}: {
  value: number;
  onSave: (n: number) => void;
  format: (n: number) => string;
  step?: number;
  className?: string;
  label: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) ref.current?.select();
  }, [editing]);

  const commit = () => {
    setEditing(false);
    const n = Number(draft.replace(',', '.').replace(/\s/g, ''));
    if (draft.trim() !== '' && Number.isFinite(n) && n !== value) onSave(n);
  };

  if (editing) {
    return (
      <input
        ref={ref}
        aria-label={label}
        type="number"
        step={step}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setEditing(false);
        }}
        className={`field num w-20 py-0 ${className}`}
      />
    );
  }
  return (
    <button
      type="button"
      title="Klikni pro úpravu"
      aria-label={`${label}: ${format(value)}, upravit`}
      onClick={() => {
        setDraft(String(Math.round(value * 1000) / 1000));
        setEditing(true);
      }}
      className={`num cursor-text px-0.5 underline decoration-rule decoration-dotted underline-offset-2 hover:bg-paper-2 hover:decoration-c1 ${className}`}
    >
      {format(value) || DASH}
    </button>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="border border-dashed border-rule px-4 py-6 text-center text-xs">
      <p className="text-ink-2">{title}</p>
      {children && <div className="mt-1 text-ink-3">{children}</div>}
    </div>
  );
}
