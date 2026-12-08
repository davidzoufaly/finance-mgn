import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { Fragment, useMemo, useState } from 'react';
import type { Snapshot, SnapshotItem } from '../../shared/types.ts';
import { ChartBox, Lines, type SeriesRow } from '../components/charts';
import { Plus, Trash2 } from 'lucide-react';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { InlineField } from '@/components/tx/InlineField';
import { NativeSelect } from '@/components/ui/native-select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EditableNumber, Empty, Panel, Tile } from '../components/widgets';
import { useDeleteSnapshot, useFinance, useSaveSnapshot } from '../lib/api';
import { assetGroups, assetSummary, avgDaysPerMillion, millionGaps, millionMilestones, snapshotPeriod, snapshotTotals, waterfall } from '../lib/calc';
import { fczk, fdate, fk, fpct, signed } from '../lib/format';
import { useToday, useYear } from '../lib/year';

/** 257 days → "8 měs.", 400 days → "1 r 1 měs." */
const spanText = (days: number): string => {
  const months = Math.round(days / 30.44);
  const y = Math.floor(months / 12);
  const m = months % 12;
  return y ? `${y} r ${m} měs.` : `${m} měs.`;
};

/**
 * Group total rows are highlighted, yet their text lines up with the rows above: the cells carry no
 * extra padding and the highlight reaches 8px past both ends as a same-coloured shadow.
 */
// written out in full: Tailwind only sees literal class names
const HL_LEFT = 'shadow-[-8px_0_0_0_color-mix(in_oklab,var(--color-raised)_50%,transparent)]';
const HL_RIGHT = 'shadow-[8px_0_0_0_color-mix(in_oklab,var(--color-raised)_50%,transparent)]';

/**
 * The picked snapshot's assets as a waterfall: one row per type, biggest first, each bar starting where
 * the previous one ended, so the last one reaches the total (bottom row).
 */
function TypeWaterfall({ parts }: { parts: readonly { type: string; value: number }[] }) {
  const { total, steps } = waterfall(parts);
  if (total <= 0) return null;
  const pct = (v: number) => `${(v / total) * 100}%`;
  // the charts' palette, in its order (see .chart in index.css)
  const COLORS = ['var(--color-blue)', 'var(--color-orange)', 'var(--color-green)', 'var(--color-purple)', 'var(--color-teal)', 'var(--color-red)', '#8e8e93'];
  return (
    <div className="space-y-2 pt-1.5 text-sm">
      {steps.map((s, i) => (
        <div key={s.type} className="grid grid-cols-[8rem_minmax(0,1fr)_8.5rem] items-center gap-3">
          <span className="truncate">{s.type}</span>
          <span className="relative h-2.5 rounded-full bg-raised">
            <span
              className="absolute inset-y-0 rounded-full"
              style={{ left: pct(s.start), width: pct(s.value), background: COLORS[i % COLORS.length] }}
            />
          </span>
          <span className="text-right tabular-nums">
            {fk(s.value)} <span className="text-muted-foreground">· {fpct(s.value / total)}</span>
          </span>
        </div>
      ))}
      <div className="grid grid-cols-[8rem_minmax(0,1fr)_8.5rem] items-center gap-3 border-t border-separator/60 pt-2 font-semibold">
        <span>Celkem</span>
        <span className="relative h-2.5 rounded-full bg-foreground/70" />
        <span className="text-right tabular-nums">{fk(total)}</span>
      </div>
    </div>
  );
}

/** % change vs the previous snapshot, green up / red down; empty when there's nothing to compare. */
function Change({ now, before, last }: { now: number; before: number | undefined; last?: boolean }) {
  const ch = before ? (now - before) / Math.abs(before) : Number.NaN;
  return (
    <td
      className={`num w-20 py-2 text-xs ${last ? `rounded-r-lg bg-raised/50 ${HL_RIGHT}` : ''} ${ch > 0 ? 'text-green' : ch < 0 ? 'text-red' : 'text-muted-foreground'}`}
    >
      {Number.isFinite(ch) ? signed(fpct(ch), ch) : ''}
    </td>
  );
}

function SummaryRow({ label, value, pct, pctLabel }: { label: string; value: string; pct?: number; pctLabel?: string }) {
  const ok = pct !== undefined && Number.isFinite(pct);
  return (
    <tr className="border-b border-separator/60">
      <td colSpan={2} className="py-2 pr-3">
        {label}
        {pctLabel && <span className="ml-1.5 text-xs text-muted-foreground">{pctLabel}</span>}
      </td>
      <td className="num py-2 font-medium">{value}</td>
      <td className={`num w-20 py-2 text-xs ${ok ? (pct > 0 ? 'text-green' : pct < 0 ? 'text-red' : '') : 'text-muted-foreground'}`}>
        {ok ? signed(fpct(pct), pct) : pct === undefined ? '' : '—'}
      </td>
    </tr>
  );
}

interface SmallKpi {
  label: string;
  value: string;
  sub?: string;
}

/** The type a new row gets in each asset block. */
const GROUP_TYPE = { liquid: 'cash', realEstate: 'nemovitost', claims: 'závazkové vztahy' } as const;

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Smazat ${label}`}
      title="Smazat položku"
      onClick={onClick}
      className="shrink-0 rounded-md p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-red focus-visible:opacity-100"
    >
      <Trash2 className="size-3.5" />
    </button>
  );
}

function AddRow({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="my-1 inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
    >
      <Plus className="size-3.5" /> Přidat
    </button>
  );
}

export const Route = createFileRoute('/majetek')({
  // the chart's period sits in the URL like Portfolio's (?range=…); 3R is the default and is left out
  validateSearch: (s: Record<string, unknown>): { range?: Range } => ({
    range: isRange(s.range) && s.range !== DEFAULT_RANGE ? s.range : undefined,
  }),
  component: AssetsPage,
});

/** the chart's lines: net worth leads, the other two are fainter and can be hidden */
const SERIES = ['Celkem', 'Aktiva', 'Likvidní'];
const SECONDARY = ['Aktiva', 'Likvidní'];
const HIDDEN_KEY = 'majetek-chart-hidden';
/** the chart's periods, like Portfolio's; `months` back from the latest snapshot, 0 = everything */
const RANGES = [
  { id: 'ytd', label: 'YTD', months: 0 },
  { id: '1r', label: '1R', months: 12 },
  { id: '3r', label: '3R', months: 36 },
  { id: '5r', label: '5R', months: 60 },
  { id: 'vse', label: 'Vše', months: 0 },
] as const;
type Range = (typeof RANGES)[number]['id'];
const isRange = (v: unknown): v is Range => RANGES.some((r) => r.id === v);
const DEFAULT_RANGE: Range = '3r';
/** YYYY-MM-DD `months` before `iso` */
const monthsBefore = (iso: string, months: number) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setMonth(d.getMonth() - months);
  return d.toLocaleDateString('sv-SE');
};
const toneOf = (n: number) => (n > 0 ? 'text-green' : n < 0 ? 'text-red' : '');

const TYPES = ['akcie', 'cash', 'valuty', 'krypto', 'zlato', 'nemovitost', 'závazkové vztahy'];

/** Rows keep a fixed order (type as in TYPES, then name), so editing a value never moves them. */
const typeRank = (t: string) => {
  const i = TYPES.indexOf(t);
  return i === -1 ? TYPES.length : i;
};
const byTypeThenName = (a: { type: string; name: string }, b: { type: string; name: string }) =>
  typeRank(a.type) - typeRank(b.type) || a.type.localeCompare(b.type, 'cs') || a.name.localeCompare(b.name, 'cs');

const periodLabel = (s: Pick<Snapshot, 'date'>) => {
  const p = snapshotPeriod(s);
  return `${p.year}-Q${p.quarter}`;
};

function AssetsPage() {
  const year = useYear();
  const { snapshots } = useFinance(year);
  const del = useDeleteSnapshot();
  const now = useToday();
  const sorted = useMemo(() => snapshots.toSorted((a, b) => b.date.localeCompare(a.date)), [snapshots]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const save = useSaveSnapshot();
  // a past year is a closed book: a new snapshot (dated today) would not belong to it
  const pastYear = year < now.getFullYear();

  const selected = sorted.find((s) => s.id === selectedId) ?? sorted[0];
  const prev = selected ? sorted[sorted.indexOf(selected) + 1] : undefined;
  const t = snapshotTotals(selected);
  const pt = snapshotTotals(prev);

  // the chart's period (in the URL); it starts at the last snapshot on or before the period's start
  const search = Route.useSearch();
  const navigate = useNavigate({ from: '/majetek' });
  const range: Range = search.range ?? DEFAULT_RANGE;
  const pickRange = (r: Range) => navigate({ search: (s) => ({ ...s, range: r === DEFAULT_RANGE ? undefined : r }) });
  const inRange = useMemo(() => {
    const asc = sorted.toReversed();
    const last = asc.at(-1);
    if (!last || range === 'vse') return asc;
    const r = RANGES.find((x) => x.id === range)!;
    const start = range === 'ytd' ? `${last.date.slice(0, 4)}-01-01` : monthsBefore(last.date, r.months);
    const base = asc.findLast((x) => x.date <= start) ?? asc[0]!;
    return asc.filter((x) => x.date >= base.date);
  }, [sorted, range]);
  // each line's change over the period, first snapshot → last
  const changes = useMemo(() => {
    const a = snapshotTotals(inRange[0]);
    const b = snapshotTotals(inRange.at(-1));
    return (
      [
        ['Celkem', 'netWorth'],
        ['Aktiva', 'assets'],
        ['Likvidní', 'liquid'],
      ] as const
    ).map(([name, key]) => {
      const abs = (b[key] - a[key]) * 1000;
      return { name, abs, pct: a[key] ? (b[key] - a[key]) / a[key] : Number.NaN };
    });
  }, [inRange]);

  const chartRows = useMemo<SeriesRow[]>(
    () =>
      inRange
        .flatMap((s) => {
          const x = snapshotTotals(s);
          const label = periodLabel(s);
          return [
            { x: label, series: 'Celkem', value: x.netWorth },
            { x: label, series: 'Aktiva', value: x.assets },
            { x: label, series: 'Likvidní', value: x.liquid },
          ];
        }),
    [inRange],
  );

  // Aktiva and Likvidní can be hidden (like the indexes on Portfolio); the choice is remembered
  const [hidden, setHidden] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => SECONDARY.includes(String(x))) : [];
    } catch {
      return [];
    }
  });
  const toggle = (series: string) =>
    setHidden((h) => {
      const next = h.includes(series) ? h.filter((x) => x !== series) : [...h, series];
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
      return next;
    });
  const shownRows = useMemo(() => chartRows.filter((r) => !hidden.includes(r.series)), [chartRows, hidden]);

  // the sheet's asset blocks with subtotals, and its summary rows
  const groups = assetGroups(selected);
  const prevGroups = assetGroups(prev);
  const summary = assetSummary(selected, snapshots);

  // when each whole million was reached, and how long a million takes on average
  const milestones = useMemo(() => millionMilestones(snapshots), [snapshots]);
  // gold dot on "Celkem" at the first snapshot at or above each million
  const millionMarkers = useMemo(() => {
    const asc = sorted.toReversed();
    return milestones.flatMap((m) => {
      const s = asc.find((x) => snapshotTotals(x).netWorth >= m.million * 1000);
      return s ? [{ x: periodLabel(s), value: snapshotTotals(s).netWorth, label: `${m.million}M` }] : [];
    });
  }, [milestones, sorted]);
  // only the milestones inside the chart's period
  const shownMarkers = useMemo(() => {
    const xs = new Set(chartRows.map((r) => r.x));
    return millionMarkers.filter((m) => xs.has(m.x));
  }, [millionMarkers, chartRows]);
  const avgDays = avgDaysPerMillion(milestones);
  const gaps = millionGaps(milestones);
  const fastest = gaps.reduce<(typeof gaps)[number] | undefined>((a, g) => (!a || g.days < a.days ? g : a), undefined);
  const slowest = gaps.reduce<(typeof gaps)[number] | undefined>((a, g) => (!a || g.days > a.days ? g : a), undefined);
  const lastMs = milestones.at(-1);
  const prevMs = milestones.at(-2);

  // everything edits in place, like the rest of the app: each change saves the whole snapshot
  const saveSelected = (patch: Partial<Pick<Snapshot, 'date' | 'label' | 'items'>>) => {
    if (!selected) return;
    const next = { ...selected, ...patch };
    save.mutate({ id: selected.id, date: next.date, label: next.label, items: next.items });
  };
  const items = selected?.items ?? [];
  const patchItem = (i: number, patch: Partial<SnapshotItem>) =>
    saveSelected({ items: items.map((it, j) => (j === i ? { ...it, ...patch } : it)) });
  const removeItem = (i: number) => {
    const it = items[i];
    if (it && confirm(`Smazat „${it.name}“ z tohoto snapshotu?`)) saveSelected({ items: items.filter((_, j) => j !== i) });
  };
  const addItem = (section: SnapshotItem['section'], type: string) => {
    let n = 1;
    while (items.some((it) => it.name === `Nová položka${n > 1 ? ` ${n}` : ''}`)) n++;
    saveSelected({ items: [...items, { section, type, name: `Nová položka${n > 1 ? ` ${n}` : ''}`, value: 0 }] });
  };
  const rename = (i: number, raw: string) => {
    const name = raw.trim();
    if (!name) return 'Zadej název.';
    if (items.some((it, j) => j !== i && it.section === items[i]?.section && it.name === name)) return 'Tento název už tu je.';
    if (name !== items[i]?.name) patchItem(i, { name });
    return null;
  };
  /** A new snapshot is a copy of the latest one, dated today; you then just change what moved. */
  const newSnapshot = () => {
    const base = sorted[0];
    const d = now.toISOString().slice(0, 10);
    save.mutate(
      { date: d, label: periodLabel({ date: d }), items: base ? base.items.map((i) => ({ ...i })) : [] },
      { onSuccess: (r) => setSelectedId((r as { id: number }).id) },
    );
  };

  const prevValue = (it: SnapshotItem) => prev?.items.find((p) => p.section === it.section && p.name === it.name)?.value;

  return (
    <div>
      <PageHeader title="Majetek" />

      {sorted.length === 0 ? (
        <Empty title="Zatím žádný snapshot">
          Snapshot = stav účtů a majetku k datu. Ideálně jednou za čtvrtletí.
          <div className="mt-3">
            {!pastYear && (
              <Button size="sm" onClick={newSnapshot}>
                <Plus /> Nový snapshot
              </Button>
            )}
          </div>
        </Empty>
      ) : (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect
              aria-label="Snapshot"
              className="w-auto"
              value={selected?.id}
              onChange={(e) => setSelectedId(Number(e.target.value))}
            >
              {sorted.map((s) => (
                <option key={s.id} value={s.id}>
                  {fdate(s.date)} · {s.label || periodLabel(s)}
                </option>
              ))}
            </NativeSelect>
            {!pastYear && (
              <Button size="sm" onClick={newSnapshot}>
                <Plus /> Nový snapshot
              </Button>
            )}
            {/* only this year's snapshots can be deleted; past years are closed */}
            {selected && snapshotPeriod(selected).year === now.getFullYear() && (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  className="hover:text-red"
                  onClick={() => {
                    if (confirm(`Smazat snapshot z ${fdate(selected.date)}?`)) {
                      del.mutate(selected.id);
                      setSelectedId(null);
                    }
                  }}
                >
                  <Trash2 /> Smazat
                </Button>
              </>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            {[
              ['Celkem', t.netWorth, pt.netWorth],
              ['Aktiva', t.assets, pt.assets],
              ['Likvidní', t.liquid, pt.liquid],
              ['Movitý majetek', t.property, pt.property],
            ].map(([label, v, p]) => {
              const delta = (v as number) - (p as number);
              return (
                <Tile
                  key={String(label)}
                  label={String(label)}
                  value={fk(v as number)}
                  sub={prev ? `${signed(fk(delta), delta)} (${signed(fpct(delta / (p as number)), delta)})` : undefined}
                />
              );
            })}
          </div>

          <ChartBox
            title="Vývoj · tis. Kč po čtvrtletích"
            legend={SERIES}
            toggleable={SECONDARY}
            hidden={hidden}
            onToggle={toggle}
            actions={
              <Tabs value={range} onValueChange={(v) => isRange(v) && pickRange(v)}>
                <TabsList aria-label="Období grafu">
                  {RANGES.map((x) => (
                    <TabsTrigger key={x.id} value={x.id} className="px-2.5">
                      {x.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            }
          >
            <div className="mb-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] tabular-nums" aria-label="Změna za období">
              {changes
                .filter((c) => !hidden.includes(c.name))
                .map((c) => (
                  <span key={c.name} className="inline-flex items-center gap-1.5">
                    <span
                      className="size-2 rounded-full"
                      style={{ background: `var(--ts-chart-${SERIES.indexOf(c.name) + 1})` }}
                    />
                    <span className="text-muted-foreground">{c.name}</span>
                    <span className={toneOf(c.abs)}>
                      {signed(fczk(c.abs), c.abs)} · {Number.isFinite(c.pct) ? signed(fpct(c.pct), c.pct) : '—'}
                    </span>
                  </span>
                ))}
            </div>
            <Lines
              rows={shownRows}
              series={SERIES}
              label="Vývoj čistého jmění"
              height={320}
              markers={shownMarkers}
              muted={SECONDARY}
              points={false}
            />
          </ChartBox>
          {/* million milestones: a compact row under the chart */}
          {milestones.length > 0 && (
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {(
                [
                  {
                  label: 'Průměrná doba na 1 mil.',
                  value: Number.isFinite(avgDays) ? spanText(avgDays) : '—',
                  sub: milestones.length > 1 ? `z ${milestones.length - 1} milionů (${milestones[0]!.million}.–${lastMs!.million}.)` : 'zatím jen jeden milion',
                  },
                  {
                  label: `Poslední milion (${lastMs!.million}.)`,
                  value: prevMs ? spanText((Date.parse(lastMs!.date) - Date.parse(prevMs.date)) / 864e5) : '—',
                  sub: `dosaženo ${fdate(lastMs!.date)}`,
                  },
                  {
                  label: fastest ? `Nejkratší milion (${fastest.million}.)` : 'Nejkratší milion',
                  value: fastest ? spanText(fastest.days) : '—',
                  sub: fastest ? `${fdate(fastest.from)} → ${fdate(fastest.to)}` : undefined,
                  },
                  {
                  label: slowest ? `Nejdelší milion (${slowest.million}.)` : 'Nejdelší milion',
                  value: slowest ? spanText(slowest.days) : '—',
                  sub: slowest ? `${fdate(slowest.from)} → ${fdate(slowest.to)}` : undefined,
                  },
                ] satisfies SmallKpi[]
              ).map((k) => (
                <div key={k.label} className="flex items-baseline gap-2 rounded-[14px] bg-card px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] text-muted-foreground">{k.label}</span>
                    <span className="block truncate text-[11px] text-muted-foreground tabular-nums">{k.sub}</span>
                  </span>
                  <span className="shrink-0 text-[15px] font-semibold tabular-nums">{k.value}</span>
                </div>
              ))}
            </div>
          )}


          <div className="grid items-start gap-2.5 lg:grid-cols-[2fr_1fr]">
            <Panel title="Aktiva" aside={prev ? `změna vs ${fdate(prev.date)}` : undefined}>
              <div className="-mx-4 overflow-x-auto px-4">
                <table className="w-full text-sm">
                  <tbody>
                    {groups.map((g) => {
                      const pg = prevGroups.find((x) => x.key === g.key);
                      return (
                        <Fragment key={g.key}>
                          <tr>
                            <th colSpan={4} className="pt-3 pb-1 text-left text-xs font-medium text-muted-foreground first:pt-1">
                              {g.label}
                            </th>
                          </tr>
                          {g.items.toSorted(byTypeThenName).map((it) => {
                            const pv = prevValue(it);
                            const i = items.indexOf(it);
                            return (
                              <tr key={`${i}-${it.name}`} className="group border-b border-separator/60">
                                <td className="py-1.5 pr-3">
                                  <span className="flex items-center gap-1">
                                    <InlineField
                                      value={it.name}
                                      display={<span className="truncate">{it.name}</span>}
                                      type="text"
                                      label={`Název ${it.name}`}
                                      tabbable
                                      onCommit={(raw) => rename(i, raw)}
                                    />
                                    <RemoveButton label={it.name} onClick={() => removeItem(i)} />
                                  </span>
                                </td>
                                <td className="py-1.5 pr-3">
                                  <select
                                    aria-label={`Typ ${it.name}`}
                                    value={it.type}
                                    onChange={(e) => patchItem(i, { type: e.target.value })}
                                    className="-ml-1 cursor-pointer rounded-md bg-transparent px-1 py-0.5 text-muted-foreground outline-none hover:bg-raised focus-visible:ring-2 focus-visible:ring-blue [color-scheme:dark]"
                                  >
                                    {[...new Set([...TYPES, it.type])].map((ty) => (
                                      <option key={ty} value={ty}>
                                        {ty}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="num py-1.5 font-medium">
                                  <EditableNumber label={`Hodnota ${it.name}`} value={it.value} format={fk} onSave={(n) => patchItem(i, { value: n })} />
                                </td>
                                <Change now={it.value} before={pv} />
                              </tr>
                            );
                          })}
                          <tr>
                            <td colSpan={4} className="pt-1">
                              <AddRow onClick={() => addItem('asset', GROUP_TYPE[g.key])} />
                            </td>
                          </tr>
                          <tr>
                            <td colSpan={2} className={`rounded-l-lg bg-raised/50 py-2 font-semibold ${HL_LEFT}`}>
                              {g.key === 'claims' ? 'Dluhy − pohledávky' : `Celkem ${g.label.toLowerCase()}`}
                            </td>
                            <td className="num bg-raised/50 py-2 font-semibold">{fk(g.total)}</td>
                            <Change now={g.total} before={pg?.total} last />
                          </tr>
                        </Fragment>
                      );
                    })}
                    <tr>
                      <th colSpan={4} className="pt-4 pb-1 text-left text-xs font-medium text-muted-foreground">
                        Souhrn
                      </th>
                    </tr>
                    <SummaryRow label="Bez pohledávek a dluhů" value={fk(summary.withoutClaims)} />
                    <SummaryRow label="Kvartálně" value={signed(fk(summary.quarter), summary.quarter)} pct={summary.quarterPct} pctLabel="Q/Q" />
                    <SummaryRow label="Meziročně" value="" pct={summary.yoyPct} pctLabel="Y/Y" />
                    <SummaryRow label="Od začátku roku" value={signed(fk(summary.ytd), summary.ytd)} pct={summary.ytdPct} />
                    <tr className="border-t-2 border-separator">
                      <td colSpan={2} className="py-2.5 font-bold">
                        Aktiva celkem
                      </td>
                      <td className="num py-2.5 font-bold">{fk(summary.total)}</td>
                      <td />
                    </tr>
                  </tbody>
                </table>
              </div>
            </Panel>
            <div className="space-y-2.5">
              <Panel title="Podle typu" className="pb-3">
                <TypeWaterfall parts={t.byType} />
              </Panel>
              <Panel title="Movitý majetek">
                {/* biggest first; `i` stays the item's index in the snapshot for edits */}
                {items
                  .map((it, i) => ({ it, i }))
                  .filter(({ it }) => it.section === 'property')
                  .toSorted((a, b) => b.it.value - a.it.value)
                  .map(({ it, i }) => (
                    <div key={`${i}-${it.name}`} className="group flex items-center justify-between gap-3 border-b border-separator/60 py-1.5 text-sm">
                      <span className="flex min-w-0 items-center gap-1">
                        <InlineField
                          value={it.name}
                          display={<span className="truncate">{it.name}</span>}
                          type="text"
                          label={`Název ${it.name}`}
                          tabbable
                          onCommit={(raw) => rename(i, raw)}
                        />
                        <RemoveButton label={it.name} onClick={() => removeItem(i)} />
                      </span>
                      <span className="font-medium">
                        <EditableNumber label={`Hodnota ${it.name}`} value={it.value} format={fk} onSave={(n) => patchItem(i, { value: n })} />
                      </span>
                    </div>
                  ))}
                <AddRow onClick={() => addItem('property', 'movitý')} />
              </Panel>
            </div>
          </div>
          <p className="px-1 text-[11px] text-muted-foreground">Čísla v tisících Kč.</p>
        </div>
      )}
    </div>
  );
}
