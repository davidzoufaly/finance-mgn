import { createFileRoute } from '@tanstack/react-router';
import { Fragment, useMemo, useState } from 'react';
import type { Snapshot, SnapshotInput, SnapshotItem, SnapshotSection } from '../../shared/types.ts';
import { ChartBox, Lines, type SeriesRow } from '../components/charts';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { PageHeader } from '@/components/shell/PageHeader';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Empty, Panel, Stat, Tile } from '../components/widgets';
import { useDeleteSnapshot, useFinance, useSaveSnapshot } from '../lib/api';
import { assetGroups, assetSummary, avgDaysPerMillion, millionGaps, millionMilestones, snapshotPeriod, snapshotTotals } from '../lib/calc';
import { fdate, fk, fpct, signed } from '../lib/format';
import { parseNumber } from '../lib/txEdit';
import { useToday, useYear } from '../lib/year';

/** 257 days → "8 měs.", 400 days → "1 r 1 měs." */
const spanText = (days: number): string => {
  const months = Math.round(days / 30.44);
  const y = Math.floor(months / 12);
  const m = months % 12;
  return y ? `${y} r ${m} měs.` : `${m} měs.`;
};

/** % change vs the previous snapshot, green up / red down; empty when there's nothing to compare. */
function Change({ now, before, last }: { now: number; before: number | undefined; last?: boolean }) {
  const ch = before ? (now - before) / Math.abs(before) : Number.NaN;
  return (
    <td
      className={`num w-20 py-2 text-xs ${last ? 'rounded-r-lg pr-2' : ''} ${ch > 0 ? 'text-green' : ch < 0 ? 'text-red' : 'text-muted-foreground'}`}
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
  tone?: 'good' | 'neutral';
}

export const Route = createFileRoute('/majetek')({ component: AssetsPage });

const TYPES = ['akcie', 'cash', 'valuty', 'krypto', 'zlato', 'nemovitost', 'závazkové vztahy'];

const periodLabel = (s: Pick<Snapshot, 'date'>) => {
  const p = snapshotPeriod(s);
  return `${p.year}-Q${p.quarter}`;
};

/** Value kept as typed (Czech comma, empty while editing); parsed only on save. */
type DraftItem = Omit<SnapshotItem, 'value'> & { value: string };
type Draft = Omit<SnapshotInput, 'items'> & { id?: number; items: DraftItem[] };

/** The value as the user types it back: Czech comma. */
const draftValue = (n: number) => String(n).replace('.', ',');

function Editor({ initial, onDone }: { initial: SnapshotInput & { id?: number }; onDone: () => void }) {
  const [s, setS] = useState<Draft>(() => ({
    ...initial,
    items: initial.items.map((it) => ({ ...it, value: draftValue(it.value) })),
  }));
  const [invalid, setInvalid] = useState(false);
  const save = useSaveSnapshot();
  const setItem = (idx: number, patch: Partial<DraftItem>) =>
    setS((p) => ({ ...p, items: p.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)) }));
  const add = (section: SnapshotSection) =>
    setS((p) => ({ ...p, items: [...p.items, { section, name: '', type: section === 'asset' ? 'cash' : 'movitý', value: '' }] }));
  const remove = (idx: number) => setS((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }));
  const parsed = s.items.map((it) => parseNumber(it.value));
  const t = snapshotTotals({ id: 0, ...s, items: s.items.map((it, i) => ({ ...it, value: parsed[i] ?? 0 })) });

  const section = (sec: SnapshotSection, title: string) => (
    <Panel
      title={title}
      aside={
        <Button type="button" variant="ghost" size="xs" onClick={() => add(sec)}>
          <Plus /> řádek
        </Button>
      }
      className="pb-3"
    >
      <div className="space-y-2 pt-1">
        {s.items.map((it, i) =>
          it.section !== sec ? null : (
            // biome-ignore lint: index is the identity while editing
            <div key={i} className="flex items-center gap-2">
              <Input aria-label="Název" className="flex-1" value={it.name} onChange={(e) => setItem(i, { name: e.target.value })} />
              {sec === 'asset' && (
                <NativeSelect aria-label="Typ" className="w-40" value={it.type} onChange={(e) => setItem(i, { type: e.target.value })}>
                  {[...new Set([...TYPES, it.type])].map((ty) => (
                    <option key={ty}>{ty}</option>
                  ))}
                </NativeSelect>
              )}
              <Input
                aria-label="Hodnota v tisících"
                inputMode="decimal"
                className="num w-28"
                value={it.value}
                aria-invalid={invalid && parsed[i] === null}
                onChange={(e) => setItem(i, { value: e.target.value })}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Odebrat"
                className="text-muted-foreground hover:text-red"
                onClick={() => remove(i)}
              >
                <X />
              </Button>
            </div>
          ),
        )}
      </div>
    </Panel>
  );

  return (
    <form
      className="space-y-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        const items: SnapshotItem[] = [];
        for (const [i, it] of s.items.entries()) {
          const value = parsed[i];
          if (value === null || value === undefined) {
            setInvalid(true);
            return;
          }
          items.push({ ...it, value });
        }
        setInvalid(false);
        save.mutate({ ...s, items }, { onSuccess: onDone });
      }}
    >
      <div className="flex flex-wrap items-end gap-4 rounded-[18px] bg-card p-4">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Datum
          <Input type="date" className="w-auto [color-scheme:dark]" value={s.date} onChange={(e) => setS({ ...s, date: e.target.value })} required />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Popisek
          <Input className="w-32" value={s.label} onChange={(e) => setS({ ...s, label: e.target.value })} />
        </label>
        <div className="ml-auto flex gap-6 text-right">
          <Stat label="Aktiva" value={fk(t.assets)} />
          <Stat label="Movitý" value={fk(t.property)} />
          <Stat label="Celkem" value={fk(t.netWorth)} />
        </div>
      </div>
      <div className="grid items-start gap-2.5 lg:grid-cols-[2fr_1fr]">
        {section('asset', 'Aktiva (tis. Kč)')}
        {section('property', 'Movitý majetek')}
      </div>
      <div className="flex gap-2 pt-2">
        <Button type="submit" disabled={save.isPending}>
          Uložit snapshot
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Zrušit
        </Button>
      </div>
      {invalid && parsed.includes(null) && <p className="text-sm text-red">Neplatná hodnota – zadej číslo (např. 1,5).</p>}
      {save.error && <p className="text-sm text-red">{save.error.message}</p>}
    </form>
  );
}

function AssetsPage() {
  const year = useYear();
  const { snapshots } = useFinance(year);
  const del = useDeleteSnapshot();
  const now = useToday();
  const sorted = useMemo(() => snapshots.toSorted((a, b) => b.date.localeCompare(a.date)), [snapshots]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editing, setEditing] = useState<(SnapshotInput & { id?: number }) | null>(null);

  const selected = sorted.find((s) => s.id === selectedId) ?? sorted[0];
  const prev = selected ? sorted[sorted.indexOf(selected) + 1] : undefined;
  const t = snapshotTotals(selected);
  const pt = snapshotTotals(prev);

  const chartRows = useMemo<SeriesRow[]>(
    () =>
      sorted
        .toReversed()
        .flatMap((s) => {
          const x = snapshotTotals(s);
          const label = periodLabel(s);
          return [
            { x: label, series: 'Celkem', value: x.netWorth },
            { x: label, series: 'Aktiva', value: x.assets },
            { x: label, series: 'Likvidní', value: x.liquid },
          ];
        }),
    [sorted],
  );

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
  const avgDays = avgDaysPerMillion(milestones);
  const gaps = millionGaps(milestones);
  const fastest = gaps.reduce<(typeof gaps)[number] | undefined>((a, g) => (!a || g.days < a.days ? g : a), undefined);
  const slowest = gaps.reduce<(typeof gaps)[number] | undefined>((a, g) => (!a || g.days > a.days ? g : a), undefined);
  const lastMs = milestones.at(-1);
  const prevMs = milestones.at(-2);

  const newSnapshot = () => {
    const base = sorted[0];
    const d = now.toISOString().slice(0, 10);
    setEditing({ date: d, label: periodLabel({ date: d }), items: base ? base.items.map((i) => ({ ...i })) : [] });
  };

  if (editing) {
    return (
      <div>
        <PageHeader title={editing.id ? 'Upravit snapshot' : 'Nový snapshot'} kicker="Majetek" />
        <Editor initial={editing} onDone={() => setEditing(null)} />
      </div>
    );
  }

  const prevValue = (it: SnapshotItem) => prev?.items.find((p) => p.section === it.section && p.name === it.name)?.value;

  return (
    <div>
      <PageHeader title="Majetek" />

      {sorted.length === 0 ? (
        <Empty title="Zatím žádný snapshot">
          Snapshot = stav účtů a majetku k datu. Ideálně jednou za čtvrtletí.
          <div className="mt-3">
            <Button size="sm" onClick={newSnapshot}>
              <Plus /> Nový snapshot
            </Button>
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
            <Button size="sm" onClick={newSnapshot}>
              <Plus /> Nový snapshot
            </Button>
            {selected && (
              <>
                <Button variant="ghost" size="sm" onClick={() => setEditing({ ...selected })}>
                  <Pencil /> Upravit
                </Button>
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

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            {[
              ['Celkem', t.netWorth, pt.netWorth],
              ['Aktiva', t.assets, pt.assets],
              ['Likvidní', t.liquid, pt.liquid],
              ['Pohledávky − dluhy', t.receivables, pt.receivables],
              ['Movitý majetek', t.property, pt.property],
            ].map(([label, v, p], i) => {
              const delta = (v as number) - (p as number);
              return (
                <Tile
                  key={String(label)}
                  label={String(label)}
                  value={fk(v as number)}
                  sub={prev ? `${signed(fk(delta), delta)} (${signed(fpct(delta / (p as number)), delta)})` : undefined}
                  tone={i === 0 && prev ? (delta >= 0 ? 'good' : 'bad') : 'neutral'}
                />
              );
            })}
          </div>

          <ChartBox title="Vývoj · tis. Kč po čtvrtletích" legend={['Celkem', 'Aktiva', 'Likvidní']}>
            <Lines
              rows={chartRows}
              series={['Celkem', 'Aktiva', 'Likvidní']}
              label="Vývoj čistého jmění"
              height={320}
              markers={millionMarkers}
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
                  tone: fastest ? 'good' : 'neutral',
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
                  <span className={cn('shrink-0 text-[15px] font-semibold tabular-nums', k.tone === 'good' && 'text-green')}>{k.value}</span>
                </div>
              ))}
            </div>
          )}


          <div className="grid items-start gap-2.5 lg:grid-cols-[2fr_1fr]">
            <Panel title="Aktiva" aside={prev ? `změna vs ${fdate(prev.date)}` : undefined}>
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
                        {g.items.map((it) => {
                          const pv = prevValue(it);
                          return (
                            <tr key={it.name} className="border-b border-separator/60">
                              <td className="py-2 pr-3">{it.name}</td>
                              <td className="py-2 pr-3 text-muted-foreground">{it.type}</td>
                              <td className="num py-2 font-medium">{fk(it.value)}</td>
                              <Change now={it.value} before={pv} />
                            </tr>
                          );
                        })}
                        <tr className="bg-raised/50">
                          <td colSpan={2} className="rounded-l-lg py-2 pl-2 font-semibold">
                            {g.key === 'claims' ? 'Dluhy − pohledávky' : `Celkem ${g.label.toLowerCase()}`}
                          </td>
                          <td className="num py-2 font-semibold">{fk(g.total)}</td>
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
                  <SummaryRow label="Rok na rok" value="" pct={summary.yoyPct} pctLabel="Y/Y" />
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
            </Panel>
            <div className="space-y-2.5">
              <Panel title="Podle typu" className="pb-3">
                <div className="space-y-3 pt-1.5">
                  {t.byType.map((b) => (
                    <div key={b.type} className="text-sm">
                      <div className="flex justify-between gap-3">
                        <span>{b.type}</span>
                        <span className="tabular-nums">
                          {fk(b.value)} <span className="text-muted-foreground">· {fpct(b.value / t.assets)}</span>
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-raised">
                        <div
                          className="h-full rounded-full bg-green"
                          style={{ width: `${Math.max(0, Math.min(100, (b.value / t.assets) * 100))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </Panel>
              <Panel title="Movitý majetek">
                {selected?.items
                  .filter((i) => i.section === 'property')
                  .map((it) => (
                    <div key={it.name} className="flex justify-between gap-3 border-b border-separator/60 py-2.5 text-sm last:border-0">
                      <span>{it.name}</span>
                      <span className="font-medium tabular-nums">{fk(it.value)}</span>
                    </div>
                  ))}
              </Panel>
            </div>
          </div>
          <p className="px-1 text-[11px] text-muted-foreground">Čísla v tisících Kč.</p>
        </div>
      )}
    </div>
  );
}
