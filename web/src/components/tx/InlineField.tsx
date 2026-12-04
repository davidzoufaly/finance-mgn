import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/** Why editing ended: enter/escape hand focus back to the row, blur leaves it where the user clicked. */
export type DoneReason = 'enter' | 'escape' | 'blur';

export interface InlineFieldProps {
  value: string;
  display: ReactNode;
  type: 'text' | 'amount' | 'date';
  label: string;
  /** Returns an error message, or null when the value was accepted. */
  onCommit(raw: string): string | null;
  className?: string;
  inputClassName?: string;
  /** id of a <datalist> with suggestions (text fields). */
  list?: string;
  /** Fixed choices: edits with a dropdown that always shows all of them (picking commits). */
  options?: string[];
  /** Controlled mode: the parent decides which single field is editing. Omit for local state. */
  editing?: boolean;
  onStart?(): void;
  onDone?(reason: DoneReason): void;
  /** When set, Tab/Shift+Tab commit and call this instead of moving focus natively. */
  onTab?(shift: boolean): void;
  /** Standalone use (not inside a keyboard-driven list): the display button joins the Tab order. */
  tabbable?: boolean;
  /** aria-label of the display button when it should differ from the input's `label`. */
  buttonLabel?: string;
}

/** Shows `display`; click → input in place. Enter/blur commit, Esc cancels, Tab → onTab. */
export function InlineField(props: InlineFieldProps) {
  const { editing: controlled, onStart, onDone, display, label, className, tabbable, buttonLabel } = props;
  const [local, setLocal] = useState(false);
  const editing = controlled ?? local;

  const end = (reason: DoneReason) => {
    if (controlled === undefined) setLocal(false);
    onDone?.(reason);
  };

  if (!editing)
    return (
      <button
        type="button"
        tabIndex={tabbable ? undefined : -1}
        aria-label={buttonLabel ?? label}
        onClick={() => {
          if (controlled === undefined) setLocal(true);
          onStart?.();
        }}
        className={cn(
          '-mx-1.5 max-w-full cursor-text whitespace-nowrap rounded-md px-1.5 text-left outline-none transition-colors duration-150 hover:bg-raised',
          className,
        )}
      >
        {display}
      </button>
    );
  return <Editor {...props} end={end} />;
}

function Editor({
  value,
  display,
  type,
  label,
  onCommit,
  onTab,
  className,
  inputClassName,
  list,
  options,
  end,
}: InlineFieldProps & { end(reason: DoneReason): void }) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const settled = useRef(false);
  const ref = useRef<HTMLInputElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (selectRef.current) {
      selectRef.current.focus();
      try {
        selectRef.current.showPicker?.(); // open the list straight away
      } catch {
        // no user gesture (e.g. focus moved by code): it just stays focused
      }
      return;
    }
    const el = ref.current;
    if (!el) return;
    el.focus();
    if (type !== 'date') el.select();
  }, [type]);

  /** true when accepted (or unchanged) */
  const commit = (): boolean => {
    if (draft === value) return true;
    const err = onCommit(draft);
    setError(err);
    return err === null;
  };
  const finish = (reason: DoneReason) => {
    settled.current = true;
    end(reason);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (commit()) finish('enter');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish('escape');
    } else if (e.key === 'Tab' && onTab) {
      e.preventDefault();
      if (commit()) {
        settled.current = true;
        onTab(e.shiftKey);
      }
    }
  };

  // The input floats over the text it replaces: the invisible copy of `display` keeps the exact
  // footprint, so editing never resizes the row or the column (no table "jump"). Numbers grow to
  // the left from their right edge, text to the right; the error shows as a bubble below.
  const right = type === 'amount';
  if (options) {
    const choices = options.includes(value) ? options : [value, ...options];
    return (
      <span className={cn('relative inline-grid min-w-0 max-w-full align-baseline', className)}>
        <span aria-hidden className="invisible col-start-1 row-start-1 truncate">
          {display}
        </span>
        <select
          ref={selectRef}
          aria-label={label}
          value={draft}
          onChange={(e) => {
            const v = e.target.value;
            setDraft(v);
            const err = v === value ? null : onCommit(v);
            setError(err);
            if (err === null) finish('enter');
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (!settled.current) finish('blur');
          }}
          className="absolute top-1/2 -left-1.5 z-30 h-[1.6em] w-[max(calc(100%+0.75rem),6rem)] -translate-y-1/2 rounded-md bg-raised px-1 text-inherit shadow-[0_0_0_2px_var(--color-blue)] outline-none [color-scheme:dark]"
        >
          {choices.map((o) => (
            <option key={o} value={o}>
              {o || '—'}
            </option>
          ))}
        </select>
      </span>
    );
  }
  return (
    <span className={cn('relative inline-grid min-w-0 max-w-full align-baseline', className)}>
      <span aria-hidden className="invisible col-start-1 row-start-1 truncate">
        {display}
      </span>
      <input
        ref={ref}
        type={type === 'date' ? 'date' : 'text'}
        inputMode={type === 'amount' ? 'decimal' : undefined}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        list={list}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          if (error) setError(null);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          // Invalid value on blur: keep the field open with the error, nothing is saved.
          if (!settled.current && commit()) finish('blur');
        }}
        className={cn(
          'absolute top-1/2 z-30 h-[1.6em] -translate-y-1/2 rounded-md bg-raised px-1.5 text-inherit shadow-[0_0_0_2px_var(--color-blue)] outline-none [color-scheme:dark]',
          right ? '-right-1.5 text-right' : '-left-1.5',
          type === 'amount' && 'num',
          error && 'shadow-[0_0_0_2px_var(--color-red)]',
          inputClassName,
          // at least as wide as the text it covers, plus room to type
          right ? 'w-[max(calc(100%+0.75rem),6.5rem)]' : 'w-[max(calc(100%+0.75rem),12rem)]',
        )}
      />
      {error && (
        <span
          role="alert"
          className={cn(
            'absolute top-full z-30 mt-1 rounded-md bg-red px-1.5 py-0.5 text-[11.5px] font-normal whitespace-nowrap text-white shadow',
            right ? 'right-0' : 'left-0',
          )}
        >
          {error}
        </span>
      )}
    </span>
  );
}
