import { Tooltip as TooltipPrimitive } from 'radix-ui';
import type { ReactNode } from 'react';

/**
 * The app's hover / focus hint, drawn like the chart tooltips (raised card, border, title in bold). Use it
 * instead of the browser's `title` tooltip. The child must be one focusable element (a button, a span with
 * tabIndex).
 */
export function Hint({
  title,
  children,
  content,
  side = 'bottom',
}: {
  /** bold first line */
  title?: ReactNode;
  /** the rest of the hint */
  content?: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  children: ReactNode;
}) {
  return (
    <TooltipPrimitive.Provider delayDuration={150}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={side}
            sideOffset={8}
            collisionPadding={8}
            className="z-50 max-w-72 rounded-[10px] border border-separator bg-raised px-3 py-2.5 text-[11px] leading-[1.4] font-medium text-foreground shadow-[0_6px_24px_rgb(0_0_0/0.14)]"
          >
            {title && <div className={content ? 'mb-1.5 font-[650]' : 'font-[650]'}>{title}</div>}
            {content}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
