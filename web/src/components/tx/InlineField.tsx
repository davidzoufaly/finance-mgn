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
  type,
  label,
  onCommit,
  onTab,
  className,
  inputClassName,
  list,
  end,
}: InlineFieldProps & { end(reason: DoneReason): void }) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const settled = useRef(false);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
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

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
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

  return (
    <span className={cn('inline-flex min-w-0 flex-col', className)}>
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
          '-mx-1.5 h-[1.6em] w-full min-w-0 rounded-md bg-blue/12 px-1.5 text-inherit outline-2 outline-blue [color-scheme:dark]',
          type === 'amount' && 'num',
          error && 'bg-red/12 outline-red',
          inputClassName,
        )}
      />
      {error && (
        <span role="alert" className="mt-0.5 text-[11.5px] font-normal text-red">
          {error}
        </span>
      )}
    </span>
  );
}
