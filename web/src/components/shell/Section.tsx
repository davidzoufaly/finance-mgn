import type { ReactNode } from 'react';

/**
 * A titled block of the overview: heading with the unit note next to it, then the content. Always open — the page is read top to bottom like the sheet.
 */
export function Section({
  id,
  title,
  note,
  big = false,
  divider = true,
  children,
}: {
  id: string;
  title: string;
  /** Small muted line next to the title, e.g. the unit of the numbers below. */
  note?: ReactNode;
  /** a larger heading (a long document, e.g. the stock analysis) */
  big?: boolean;
  /** a line above the heading (off where the space alone separates the sections) */
  divider?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={`section-${id}`}
      className={divider ? 'scroll-mt-16 border-t border-separator pt-6' : 'scroll-mt-16 pt-6'}
    >
      <div className="mb-3 flex items-baseline gap-3 px-1">
        <h2
          id={`section-${id}`}
          className={big ? 'text-2xl font-bold tracking-tight' : 'text-lg font-semibold tracking-tight'}
        >
          {title}
        </h2>
        {note !== undefined && <span className="text-[11px] text-muted-foreground">{note}</span>}
      </div>
      <div className="space-y-2.5">{children}</div>
    </section>
  );
}
