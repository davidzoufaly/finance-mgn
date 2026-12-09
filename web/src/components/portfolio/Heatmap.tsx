import { Tooltip as TooltipPrimitive } from 'radix-ui';
import { useMemo } from 'react';
import { fczk, fmoney, fpct, signed } from '@/lib/format';
import type { Position } from '@/lib/portfolio';
import { treemap } from '@/lib/treemap';

/** the box the tiles are laid out in (percent units, ~16:9) */
const W = 100;
const H = 56;
/** ±3 % and beyond is full red / green */
const FULL = 0.03;

const tileColor = (pct: number | undefined) => {
  if (pct === undefined || !Number.isFinite(pct) || pct === 0) return '#3a3a3c';
  const share = Math.round(Math.min(1, Math.abs(pct) / FULL) * 85) + 15;
  return `color-mix(in oklab, var(--color-${pct > 0 ? 'green' : 'red'}) ${share}%, #3a3a3c)`;
};

/** A row of the tooltip, like the charts' (.ts-chart-tooltip). */
function TipRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right tabular-nums">{value}</span>
    </div>
  );
}

/** One tile: its size (Kč), today's change and what its tooltip says. */
export interface HeatTile {
  key: string;
  label: string;
  value: number;
  dayGain?: number;
  dayPct?: number;
  /** the tooltip's heading (default: the label) */
  title?: string;
  /** extra tooltip rows under Hodnota / Dnes */
  rows?: { label: string; value: string }[];
}

/** Open positions as tiles: size = market value, colour = today's change. */
export function Heatmap({ positions }: { positions: Position[] }) {
  const tiles = useMemo<HeatTile[]>(
    () =>
      positions.map((p) => ({
        key: p.key,
        label: p.symbol,
        value: p.value ?? 0,
        dayGain: p.dayGain,
        dayPct: p.dayPct,
        title: `${p.symbol} · ${p.broker === 'fio' ? 'Fio' : 'T212'}`,
        rows: [
          // the current price, in the stock's own currency
          { label: 'Cena', value: p.price === undefined ? '—' : fmoney(p.price, p.currency) },
          {
            label: 'Zisk',
            value:
              p.gain === undefined
                ? '—'
                : `${signed(fczk(p.gain), p.gain)} · ${signed(fpct(p.gainPct ?? 0), p.gainPct ?? 0)}`,
          },
        ],
      })),
    [positions],
  );
  return <HeatTiles tiles={tiles} label="Pozice podle hodnoty a dnešní změny" />;
}

/** Tiles laid out by value (a treemap), coloured by today's change, each with a tooltip. */
export function HeatTiles({ tiles, label }: { tiles: HeatTile[]; label: string }) {
  const rects = useMemo(
    () =>
      treemap(
        tiles.map((t) => ({ key: t.key, value: t.value })),
        W,
        H,
      ),
    [tiles],
  );
  const byKey = useMemo(() => new Map(tiles.map((t) => [t.key, t])), [tiles]);
  // each tile's share of the whole, shown next to its value (like the donut's tooltip)
  const total = useMemo(() => tiles.reduce((a, t) => a + t.value, 0), [tiles]);
  return (
    <TooltipPrimitive.Provider delayDuration={80}>
      <div className="relative aspect-[100/56] w-full overflow-hidden rounded-[10px]" role="img" aria-label={label}>
        {rects.map((r) => {
          const p = byKey.get(r.key)!;
          const big = r.w > 9 && r.h > 7;
          return (
            <TooltipPrimitive.Root key={r.key}>
              <TooltipPrimitive.Trigger asChild>
                <div
                  tabIndex={0}
                  className="absolute flex flex-col items-center justify-center overflow-hidden border border-card text-center outline-none transition-[filter] hover:brightness-125 focus-visible:ring-2 focus-visible:ring-blue"
                  style={{
                    left: `${(r.x / W) * 100}%`,
                    top: `${(r.y / H) * 100}%`,
                    width: `${(r.w / W) * 100}%`,
                    height: `${(r.h / H) * 100}%`,
                    background: tileColor(p.dayPct),
                  }}
                >
                  {big && (
                    <>
                      <span className="truncate px-1 text-[12px] font-semibold text-white">{p.label}</span>
                      <span className="text-[11px] text-white/80 tabular-nums">
                        {p.dayPct === undefined ? '—' : signed(fpct(p.dayPct), p.dayPct)}
                      </span>
                    </>
                  )}
                </div>
              </TooltipPrimitive.Trigger>
              <TooltipPrimitive.Portal>
                <TooltipPrimitive.Content
                  side="top"
                  sideOffset={6}
                  collisionPadding={8}
                  className="z-50 min-w-44 rounded-[10px] border border-separator bg-raised px-[0.55rem] py-[0.4rem] text-[10.5px] leading-[1.4] font-medium whitespace-nowrap text-foreground shadow-[0_6px_24px_rgb(0_0_0/0.14)]"
                >
                  <div className="mb-[0.3rem] font-[650]">{p.title ?? p.label}</div>
                  <TipRow label="Hodnota" value={`${fczk(p.value)} · ${fpct(total ? p.value / total : Number.NaN)}`} />
                  <TipRow
                    label="Dnes"
                    value={
                      p.dayGain === undefined
                        ? '—'
                        : `${signed(fczk(p.dayGain), p.dayGain)} · ${signed(fpct(p.dayPct ?? 0), p.dayPct ?? 0)}`
                    }
                  />
                  {p.rows?.map((row) => (
                    <TipRow key={row.label} label={row.label} value={row.value} />
                  ))}
                </TooltipPrimitive.Content>
              </TooltipPrimitive.Portal>
            </TooltipPrimitive.Root>
          );
        })}
      </div>
    </TooltipPrimitive.Provider>
  );
}
