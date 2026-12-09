import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { marketQuery } from '@/lib/api';
import { fpct, showsZero, signed } from '@/lib/format';
import { Hint } from '@/components/ui/hint';
import { MARKETS, type MarketQuote, type MarketReturns } from '@/lib/market';

const points = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 2 });
/** big numbers (S&P, STOXX, Bitcoin) without decimals, small ones with two */
const fpoints = (n: number) =>
  n >= 1000 ? new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 0 }).format(n) : points.format(n);

const toneOf = (q: MarketQuote) => {
  const shown = fpct(q.changePct);
  return !Number.isFinite(q.changePct) || showsZero(shown) ? '' : q.changePct > 0 ? 'text-green' : 'text-red';
};
const strokeOf = (q: MarketQuote) =>
  !Number.isFinite(q.changePct) || showsZero(fpct(q.changePct))
    ? 'var(--color-muted-foreground)'
    : q.changePct > 0
      ? 'var(--color-green)'
      : 'var(--color-red)';

const PERIODS: { key: keyof MarketReturns; label: string }[] = [
  { key: 'm3', label: '3 měsíce' },
  { key: 'm6', label: '6 měsíců' },
  { key: 'ytd', label: 'Od začátku roku' },
  { key: 'y1', label: '1 rok' },
];

/** The hint over a market: how its index did over 3 and 6 months, this year and a year. */
function ReturnsHint({ q }: { q: MarketQuote }) {
  const r = q.returns ?? {};
  // Yahoo keeps no daily history for some indexes (PX): say so instead of a column of dashes
  if (Object.keys(r).length === 0)
    return (
      <span className="text-muted-foreground">Yahoo k tomuto indexu nemá historii, jen dnešní cenu.</span>
    );
  return (
    <span className="grid grid-cols-[1fr_auto] gap-x-5 gap-y-0.5 tabular-nums">
      {PERIODS.map((p) => {
        const v = r[p.key];
        const shown = v === undefined ? '—' : signed(fpct(v), v);
        const tone = v === undefined || showsZero(shown) ? '' : v > 0 ? 'text-green' : 'text-red';
        return [
          <span key={`${p.key}-l`} className="text-muted-foreground">
            {p.label}
          </span>,
          <span key={`${p.key}-v`} className={`text-right ${tone}`}>
            {shown}
          </span>,
        ];
      })}
    </span>
  );
}

/** Today's prices as a small line, with the previous close as a dotted level. */
function Spark({ q }: { q: MarketQuote }) {
  const W = 28;
  const H = 14;
  const ys = q.points;
  if (ys.length < 2) return <span className="block h-[14px] w-[28px] shrink-0" />;
  const level = Number.isFinite(q.previousClose) ? q.previousClose : undefined;
  const lo = Math.min(...ys, level ?? Infinity);
  const hi = Math.max(...ys, level ?? -Infinity);
  const y = (v: number) => (hi === lo ? H / 2 : 1 + (H - 2) * (1 - (v - lo) / (hi - lo)));
  const x = (i: number) => (i / (ys.length - 1)) * W;
  const d = ys.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <svg
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      aria-hidden
      className="block shrink-0 overflow-visible"
    >
      {level !== undefined && (
        <line
          x1={0}
          x2={W}
          y1={y(level)}
          y2={y(level)}
          stroke="var(--color-separator)"
          strokeDasharray="2 2"
        />
      )}
      <path
        d={d}
        fill="none"
        stroke={strokeOf(q)}
        strokeWidth={1.2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * A narrow strip of the markets: the level (index points; Bitcoin and gold in US$), today's change in %, and
 * today's prices as a small line. Loads on its own (the page doesn't wait for it) and updates every minute.
 */
/** True on a touch screen without hover (a phone, a tablet): hints open on a tap there, not on hover. */
const noHover = () => typeof window !== 'undefined' && window.matchMedia('(hover: none)').matches;
const useNoHover = () =>
  useSyncExternalStore(
    (on) => {
      const m = window.matchMedia('(hover: none)');
      m.addEventListener('change', on);
      return () => m.removeEventListener('change', on);
    },
    noHover,
    () => false,
  );

const yahooUrl = (symbol: string) => `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`;
const titleOf = (q: MarketQuote) => (q.future ? q.name.replace(/ futures.*/, '') : q.name);
const ITEM =
  'flex flex-1 items-center justify-between gap-1.5 px-2.5 py-1.5 text-[11px] whitespace-nowrap tabular-nums outline-none transition-colors hover:bg-raised/60 focus-visible:ring-2 focus-visible:ring-blue focus-visible:ring-inset';

/** One line: name, level, today's % and today's line. */
function ItemBody({ q }: { q: MarketQuote }) {
  return (
    <>
      <span className="text-muted-foreground">
        {q.short ?? q.name}
        {/* the market is closed: this is its future */}
        {q.future && <sup className="ml-0.5 text-[9px]">fut</sup>}
      </span>
      <span className="font-semibold">{fpoints(q.price)}</span>
      <span className={toneOf(q)}>
        {Number.isFinite(q.changePct) ? signed(fpct(q.changePct), q.changePct) : '—'}
      </span>
      <Spark q={q} />
    </>
  );
}

/** The strip while the quotes load: the same items and height, names shown, numbers as grey bars, so the page doesn't jump. */
function StripSkeleton() {
  const bar = 'h-[11px] animate-pulse rounded-sm bg-raised';
  return (
    <section aria-label="Trhy dnes" aria-busy className="overflow-x-auto rounded-xl bg-card [scrollbar-width:none]">
      <ul className="flex min-w-max gap-px bg-separator">
        {MARKETS.map((m) => (
          <li key={m.symbol} className="flex flex-auto bg-card">
            <span className={ITEM.replace('hover:bg-raised/60', '')}>
              <span className="text-muted-foreground">{m.short ?? m.name}</span>
              <span className={`${bar} w-9`} />
              <span className={`${bar} w-7`} />
              <span className={`${bar} h-[14px]! w-[28px]`} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A narrow strip of the markets: the level (index points; Bitcoin and gold in US$), today's change in %, and
 * today's prices as a small line. Loads on its own (the page doesn't wait for it) and updates every minute.
 * With a mouse, hovering shows the longer-term returns and a click opens Yahoo; on a touch screen a tap opens
 * a small panel with the returns and the Yahoo link.
 */
export function MarketStrip() {
  const { data: quotes, isPending } = useQuery(marketQuery);
  const touch = useNoHover();
  if (isPending) return <StripSkeleton />;
  if (!quotes?.length) return null;
  return (
    <section aria-label="Trhy dnes" className="overflow-x-auto rounded-xl bg-card [scrollbar-width:none]">
      {/* one line: each item as wide as it needs, the spare width shared out; too narrow (a phone) scrolls sideways. Thin lines between items (gap over the separator colour) */}
      <ul className="flex min-w-max gap-px bg-separator">
        {quotes.map((q) => {
          const label = `${q.name} ${fpoints(q.price)}, ${q.future ? 'trh je zavřený' : 'dnes'} ${signed(fpct(q.changePct), q.changePct)}`;
          return (
            <li key={q.symbol} className="flex flex-auto bg-card">
              {touch ? (
                <Popover>
                  <PopoverTrigger className={`${ITEM} min-h-11`} aria-label={`${label}: výkonnost`}>
                    <ItemBody q={q} />
                  </PopoverTrigger>
                  <PopoverContent
                    side="bottom"
                    collisionPadding={8}
                    className="w-60 rounded-[10px] border-separator bg-raised p-3 text-[12px] font-medium text-foreground"
                  >
                    <div className="mb-1.5 font-[650]">{titleOf(q)}</div>
                    <ReturnsHint q={q} />
                    <a
                      href={yahooUrl(q.symbol)}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2.5 inline-flex min-h-9 items-center gap-1 text-blue"
                    >
                      Otevřít na Yahoo <ExternalLink className="size-3.5" />
                    </a>
                  </PopoverContent>
                </Popover>
              ) : (
                // hover or focus: how the index did over longer periods; a click opens it on Yahoo Finance
                <Hint title={titleOf(q)} content={<ReturnsHint q={q} />}>
                  <a
                    href={yahooUrl(q.symbol)}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`${label} (Yahoo Finance)`}
                    className={ITEM}
                  >
                    <ItemBody q={q} />
                  </a>
                </Hint>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
