import type { ReactNode } from 'react';

/**
 * A titled block of the overview: heading with its headline number on the right, the unit note
 * under it, then the content. Always open — the page is read top to bottom like the sheet.
 */
export function Section({
  id,
  title,
  summary,
  note,
  children,
}: {
  id: string;
  title: string;
  summary?: ReactNode;
  /** Small muted line next to the title, e.g. the unit of the numbers below. */
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={`section-${id}`} className="scroll-mt-16 border-t border-separator pt-6">
      <div className="mb-3 flex items-baseline gap-3 px-1">
        <h2 id={`section-${id}`} className="text-lg font-semibold tracking-tight">
          {title}
        </h2>
        {note !== undefined && <span className="text-[11px] text-muted-foreground">{note}</span>}
        {summary !== undefined && (
          <span className="ml-auto text-[15px] font-medium text-muted-foreground tabular-nums">{summary}</span>
        )}
      </div>
      <div className="space-y-2.5">{children}</div>
    </section>
  );
}
