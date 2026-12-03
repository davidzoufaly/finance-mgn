import { createFileRoute } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import type { Snapshot, SnapshotInput, SnapshotItem, SnapshotSection } from '../../shared/types.ts';
import { ChartBox, Lines, type SeriesRow } from '../components/charts';
import { Empty, PageHeader, SectionTitle, Stat } from '../components/ui';
import { useDeleteSnapshot, useFinance, useSaveSnapshot } from '../lib/api';
import { snapshotPeriod, snapshotTotals } from '../lib/calc';
import { fdate, fk, fpct, signed } from '../lib/format';
import { useToday, useYear } from '../lib/year';

export const Route = createFileRoute('/majetek')({ component: AssetsPage });

const TYPES = ['akcie', 'cash', 'valuty', 'krypto', 'zlato', 'nemovitost', 'závazkové vztahy'];

const periodLabel = (s: Pick<Snapshot, 'date'>) => {
  const p = snapshotPeriod(s);
  return `${p.year}-Q${p.quarter}`;
};

function Editor({ initial, onDone }: { initial: SnapshotInput & { id?: number }; onDone: () => void }) {
  const [s, setS] = useState(initial);
  const save = useSaveSnapshot();
  const setItem = (idx: number, patch: Partial<SnapshotItem>) =>
    setS((p) => ({ ...p, items: p.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)) }));
  const add = (section: SnapshotSection) =>
    setS((p) => ({ ...p, items: [...p.items, { section, name: '', type: section === 'asset' ? 'cash' : 'movitý', value: 0 }] }));
  const remove = (idx: number) => setS((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }));
  const t = snapshotTotals({ id: 0, ...s });

  const section = (sec: SnapshotSection, title: string) => (
    <div>
      <SectionTitle aside={<button type="button" className="hover:text-moss" onClick={() => add(sec)}>+ řádek</button>}>{title}</SectionTitle>
      <div className="space-y-1">
        {s.items.map((it, i) =>
          it.section !== sec ? null : (
            // biome-ignore lint: index is the identity while editing
            <div key={i} className="flex items-center gap-2">
              <input aria-label="Název" className="field flex-1" value={it.name} onChange={(e) => setItem(i, { name: e.target.value })} />
              {sec === 'asset' && (
                <select aria-label="Typ" className="field w-40" value={it.type} onChange={(e) => setItem(i, { type: e.target.value })}>
                  {[...new Set([...TYPES, it.type])].map((ty) => (
                    <option key={ty}>{ty}</option>
                  ))}
                </select>
              )}
              <input
                aria-label="Hodnota v tisících"
                type="number"
                step="0.1"
                className="field num w-28"
                value={it.value}
                onChange={(e) => setItem(i, { value: Number(e.target.value) })}
              />
              <button type="button" aria-label="Odebrat" className="px-1 text-ink-3 hover:text-clay" onClick={() => remove(i)}>
                ×
              </button>
            </div>
          ),
        )}
      </div>
    </div>
  );

  return (
    <form
      className="space-y-6 rounded-none bg-paper-2 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(s, { onSuccess: onDone });
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-ink-3">
          Datum
          <input type="date" className="field" value={s.date} onChange={(e) => setS({ ...s, date: e.target.value })} required />
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-3">
          Popisek
          <input className="field w-32" value={s.label} onChange={(e) => setS({ ...s, label: e.target.value })} />
        </label>
        <div className="ml-auto flex gap-6">
          <Stat label="Aktiva" value={fk(t.assets)} />
          <Stat label="Movitý" value={fk(t.property)} />
          <Stat label="Celkem" value={fk(t.netWorth)} />
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        {section('asset', 'Aktiva (tis. Kč)')}
        {section('property', 'Movitý majetek')}
      </div>
      <div className="flex gap-2">
        <button type="submit" className="btn-primary" disabled={save.isPending}>
          Uložit snapshot
        </button>
        <button type="button" className="btn-ghost" onClick={onDone}>
          Zrušit
        </button>
      </div>
      {save.error && <p className="text-sm text-clay">{save.error.message}</p>}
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

  const newSnapshot = () => {
    const base = sorted[0];
    const d = now.toISOString().slice(0, 10);
    setEditing({ date: d, label: periodLabel({ date: d }), items: base ? base.items.map((i) => ({ ...i })) : [] });
  };

  if (editing) {
    return (
      <div>
        <PageHeader title={editing.id ? 'Upravit snapshot' : 'Nový snapshot'} />
        <Editor initial={editing} onDone={() => setEditing(null)} />
      </div>
    );
  }

  const prevValue = (it: SnapshotItem) => prev?.items.find((p) => p.section === it.section && p.name === it.name)?.value;

  return (
    <div className="space-y-4">
      <PageHeader title="Majetek">
        <button type="button" className="btn-primary" onClick={newSnapshot}>
          + Nový snapshot
        </button>
      </PageHeader>

      {sorted.length === 0 ? (
        <Empty title="Zatím žádný snapshot">Snapshot = stav účtů a majetku k datu. Ideálně jednou za čtvrtletí.</Empty>
      ) : (
        <>
          <section>
            <SectionTitle aside="tis. Kč · po čtvrtletích">Vývoj</SectionTitle>
            <ChartBox legend={['Celkem', 'Aktiva', 'Likvidní']}>
              <Lines rows={chartRows} series={['Celkem', 'Aktiva', 'Likvidní']} label="Vývoj čistého jmění" height={280} />
            </ChartBox>
          </section>

          <section>
            <div className="mb-6 flex flex-wrap items-end gap-4">
              <select
                aria-label="Snapshot"
                className="field"
                value={selected?.id}
                onChange={(e) => setSelectedId(Number(e.target.value))}
              >
                {sorted.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fdate(s.date)} · {s.label || periodLabel(s)}
                  </option>
                ))}
              </select>
              {selected && (
                <>
                  <button type="button" className="btn-ghost" onClick={() => setEditing({ ...selected })}>
                    Upravit
                  </button>
                  <button
                    type="button"
                    className="btn-ghost hover:text-clay"
                    onClick={() => {
                      if (confirm(`Smazat snapshot z ${fdate(selected.date)}?`)) {
                        del.mutate(selected.id);
                        setSelectedId(null);
                      }
                    }}
                  >
                    Smazat
                  </button>
                </>
              )}
            </div>

            <div className="mb-4 grid grid-cols-2 gap-6 sm:grid-cols-5">
              {[
                ['Celkem', t.netWorth, pt.netWorth],
                ['Aktiva', t.assets, pt.assets],
                ['Likvidní', t.liquid, pt.liquid],
                ['Pohledávky − dluhy', t.receivables, pt.receivables],
                ['Movitý majetek', t.property, pt.property],
              ].map(([label, v, p], i) => {
                const delta = (v as number) - (p as number);
                return (
                  <Stat
                    key={String(label)}
                    label={String(label)}
                    value={fk(v as number)}
                    big={i === 0}
                    sub={prev ? `${signed(fk(delta), delta)} (${signed(fpct(delta / (p as number)), delta)})` : undefined}
                    tone={i === 0 && prev ? (delta >= 0 ? 'good' : 'bad') : 'neutral'}
                  />
                );
              })}
            </div>

            <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
              <div>
                <SectionTitle aside={prev ? `vs ${fdate(prev.date)}` : undefined}>Aktiva</SectionTitle>
                <table className="w-full text-sm">
                  <tbody>
                    {selected?.items
                      .filter((i) => i.section === 'asset')
                      .map((it) => {
                        const pv = prevValue(it);
                        const ch = pv ? (it.value - pv) / Math.abs(pv) : Number.NaN;
                        return (
                          <tr key={it.name} className="border-b border-rule/60">
                            <td className="py-0.5">{it.name}</td>
                            <td className="py-0.5 text-ink-3">{it.type}</td>
                            <td className="num py-0.5">{fk(it.value)}</td>
                            <td className={`num w-20 py-0.5 text-xs ${ch > 0 ? 'text-moss' : ch < 0 ? 'text-clay' : 'text-ink-3'}`}>
                              {Number.isFinite(ch) ? signed(fpct(ch), ch) : ''}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
              <div className="space-y-6">
                <div>
                  <SectionTitle>Podle typu</SectionTitle>
                  {t.byType.map((b) => (
                    <div key={b.type} className="py-0.5 text-sm">
                      <div className="flex justify-between">
                        <span>{b.type}</span>
                        <span className="tabular-nums">
                          {fk(b.value)} <span className="text-ink-3">· {fpct(b.value / t.assets)}</span>
                        </span>
                      </div>
                      <div className="mt-1 h-1 bg-paper-2">
                        <div className="h-1 bg-moss" style={{ width: `${Math.max(0, Math.min(100, (b.value / t.assets) * 100))}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
                <div>
                  <SectionTitle>Movitý majetek</SectionTitle>
                  {selected?.items
                    .filter((i) => i.section === 'property')
                    .map((it) => (
                      <div key={it.name} className="flex justify-between border-b border-rule/60 py-0.5 text-sm">
                        <span>{it.name}</span>
                        <span className="tabular-nums">{fk(it.value)}</span>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
