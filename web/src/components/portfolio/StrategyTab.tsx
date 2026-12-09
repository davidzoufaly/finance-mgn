import { GripVertical, Plus, Trash2 } from 'lucide-react';
import { type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type StrategyCategory, useSaveStrategy, useStrategy } from '@/lib/api';
import { Panel } from '../widgets';

const MAX = 1000;
const iconBtn =
  'rounded p-1 text-muted-foreground outline-none transition-colors hover:text-red focus-visible:ring-2 focus-visible:ring-blue';

/**
 * Portfolio → Strategie: my rules as two lists of short texts. Investování is one markdown file in the
 * /stock-analysis skill (a bullet per rule), which the skill reads as the source of truth; Obecné (general
 * money rules: allocation, buffers, goals) lives in the app's database and the skill never sees it.
 */
export function StrategyTab() {
  const { investing, general, path } = useStrategy();
  return (
    <div className="grid items-start gap-2.5 lg:grid-cols-2">
      <RuleList
        category="investing"
        title="Investování"
        items={investing}
        aside={
          <span className="truncate text-[11px] text-muted-foreground" title={`${path} (čte ho skill /stock-analysis)`}>
            {path.replace(/^\/Users\/[^/]+/, '~')}
          </span>
        }
      />
      <RuleList
        category="general"
        title="Obecné"
        items={general}
        aside={<span className="text-[11px] text-muted-foreground">v databázi appky</span>}
      />
    </div>
  );
}

function RuleList({
  category,
  title,
  items,
  aside,
}: {
  category: StrategyCategory;
  title: string;
  items: string[];
  aside: ReactNode;
}) {
  const saveMut = useSaveStrategy();
  const save = { mutate: (next: string[]) => saveMut.mutate({ category, items: next }), isPending: saveMut.isPending };
  const [draft, setDraft] = useState('');
  // the rule being edited: a click anywhere on its row starts it
  const [editing, setEditing] = useState<number | null>(null);
  // drag and drop by the handle: the row may be dragged while its handle is held
  const [armed, setArmed] = useState<number | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const [over, setOver] = useState<{ i: number; at: 'before' | 'after' } | null>(null);
  const endDrag = () => {
    setArmed(null);
    setDragged(null);
    setOver(null);
  };
  /** moves rule `from` so it ends up at index `to` (in the list without it) and saves */
  const move = (from: number, to: number) => {
    if (to < 0 || to > items.length - 1 || to === from) return;
    const next = items.filter((_, j) => j !== from);
    next.splice(to, 0, items[from] as string);
    setEditing(null);
    save.mutate(next);
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || text.length > MAX) return;
    save.mutate([...items, text]);
    setDraft('');
  };

  return (
    <Panel
      title={title}
      aside={aside}
    >
      {items.length === 0 ? (
        <p className="py-2 text-muted-foreground">Zatím žádná pravidla. Přidej první dole.</p>
      ) : (
        <ol className="divide-y divide-separator/60">
          {items.map((item, i) => (
            // the index is the identity: the list is only ever edited here, one change at a time
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <li
              key={i}
              draggable={armed === i}
              onDragStart={(e: DragEvent) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', item);
                setDragged(i);
              }}
              onDragOver={(e: DragEvent<HTMLLIElement>) => {
                if (dragged === null) return;
                e.preventDefault();
                const box = e.currentTarget.getBoundingClientRect();
                const at = e.clientY < box.top + box.height / 2 ? 'before' : 'after';
                if (over?.i !== i || over.at !== at) setOver({ i, at });
              }}
              onDrop={(e: DragEvent) => {
                e.preventDefault();
                if (dragged !== null && over && dragged !== over.i) {
                  // where it lands in the list without the dragged rule
                  const target = over.i - (over.i > dragged ? 1 : 0);
                  move(dragged, over.at === 'before' ? target : target + 1);
                }
                endDrag();
              }}
              onDragEnd={endDrag}
              className={`group -mx-2 flex cursor-text items-start gap-1 rounded-md px-2 py-1.5 transition-colors ${
                editing === i ? 'bg-raised shadow-[inset_0_0_0_1px_var(--color-blue)]' : 'hover:bg-raised/40'
              } ${dragged === i ? 'opacity-40' : ''} ${
                dragged !== null && dragged !== i && over?.i === i
                  ? over.at === 'before'
                    ? 'shadow-[inset_0_2px_0_var(--color-blue)]'
                    : 'shadow-[inset_0_-2px_0_var(--color-blue)]'
                  : ''
              }`}
              onClick={() => setEditing(i)}
            >
              <button
                type="button"
                aria-label={`Pořadí pravidla ${i + 1} z ${items.length}. Přesuň šipkami nahoru a dolů.`}
                className="-ml-1 cursor-grab self-center rounded p-0.5 text-muted-foreground opacity-0 outline-none transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-blue active:cursor-grabbing"
                onPointerDown={() => setArmed(i)}
                onPointerUp={() => setArmed(null)}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e: KeyboardEvent) => {
                  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                  e.preventDefault();
                  move(i, e.key === 'ArrowUp' ? i - 1 : i + 1);
                }}
              >
                <GripVertical className="size-3.5" />
              </button>
              <span className="mr-1 w-5 shrink-0 pt-px text-right text-muted-foreground tabular-nums">{i + 1}</span>
              <div className="min-w-0 flex-1">
                {editing === i ? (
                  <RuleEditor
                    value={item}
                    label={`Pravidlo ${i + 1}`}
                    onDone={(next) => {
                      setEditing(null);
                      if (next !== null && next !== item) save.mutate(items.map((x, j) => (j === i ? next : x)));
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    aria-label={`Upravit pravidlo ${i + 1}: ${item}`}
                    className="block w-full text-left outline-none focus-visible:text-blue"
                  >
                    {item}
                  </button>
                )}
              </div>
              <button
                type="button"
                aria-label={`Smazat pravidlo ${i + 1}`}
                className={`${iconBtn} opacity-0 group-hover:opacity-100 focus-visible:opacity-100`}
                onClick={(e) => {
                  // only delete, don't start editing the row
                  e.stopPropagation();
                  setEditing(null);
                  save.mutate(items.filter((_, j) => j !== i));
                }}
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ol>
      )}
      <form onSubmit={add} className="flex items-center gap-2 border-t border-separator/60 py-2">
        <Input
          aria-label={`Nové pravidlo: ${title}`}
          placeholder="Nové pravidlo…"
          value={draft}
          maxLength={MAX}
          onChange={(e) => setDraft(e.target.value)}
          className="h-8"
        />
        <Button size="sm" type="submit" disabled={!draft.trim() || save.isPending}>
          <Plus /> Přidat
        </Button>
      </form>
    </Panel>
  );
}

/** A textarea as tall as its text, so it wraps exactly like the row it replaces. */
const fit = (el: HTMLTextAreaElement) => {
  el.style.height = '0';
  el.style.height = `${el.scrollHeight}px`;
};

/**
 * Edits a rule in place: the text itself becomes editable, across the whole row, wrapping like the text it
 * replaces (no box on top of it). Enter or leaving the row saves, Esc cancels; an empty rule is not saved
 * (delete it with the bin).
 */
function RuleEditor({
  value,
  label,
  onDone,
}: {
  value: string;
  label: string;
  /** the new text, or null when cancelled */
  onDone(next: string | null): void;
}) {
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const finish = (next: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(next);
  };
  const commit = () => {
    const next = draft.replace(/\s+/g, ' ').trim();
    finish(next === '' || next.length > MAX ? null : next);
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    fit(el);
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <textarea
      ref={ref}
      rows={1}
      aria-label={label}
      value={draft}
      maxLength={MAX}
      onChange={(e) => {
        setDraft(e.target.value);
        fit(e.target);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(null);
        }
      }}
      onBlur={commit}
      className="block w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-inherit leading-[inherit] outline-none"
    />
  );
}
