import { ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

const storageKey = (id: string) => `section:${id}`;

const readOpen = (id: string, fallback: boolean): boolean => {
  try {
    const v = localStorage.getItem(storageKey(id));
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
};

const writeOpen = (id: string, open: boolean) => {
  try {
    localStorage.setItem(storageKey(id), open ? '1' : '0');
  } catch {
    // storage full or blocked: the state just isn't remembered
  }
};

/** Collapsible group card. Open/closed state is remembered in `localStorage['section:' + id]`. */
export function Section({
  id,
  title,
  summary,
  note,
  defaultOpen = false,
  children,
}: {
  id: string;
  title: string;
  summary?: ReactNode;
  /** Small muted line at the top of the expanded content, e.g. the unit of its numbers. */
  note?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => readOpen(id, defaultOpen));
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    writeOpen(id, next);
  };

  return (
    <Collapsible open={open} onOpenChange={onOpenChange} asChild>
      <section aria-labelledby={`section-${id}`}>
        <h2>
          <CollapsibleTrigger className="group flex w-full items-center gap-3 rounded-[18px] bg-card px-4 py-3.5 text-left transition-colors duration-150 ease-out hover:bg-raised focus-visible:ring-[3px] focus-visible:ring-blue/50 focus-visible:outline-none">
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out group-data-[state=open]:rotate-90"
            />
            <span id={`section-${id}`} className="flex-1 text-[15px] font-semibold">{title}</span>
            {summary !== undefined && (
              <span className="text-[15px] font-medium text-muted-foreground tabular-nums">{summary}</span>
            )}
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent className="space-y-2.5 pt-2.5">
          {note !== undefined && <p className="px-1 text-right text-[11px] text-muted-foreground">{note}</p>}
          {children}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
