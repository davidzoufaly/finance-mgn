import { Check, ChevronRight, ExternalLink, RotateCcw, Trash2, TriangleAlert } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import type { PortfolioData, WatchAction } from '../../../shared/types';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Hint } from '@/components/ui/hint';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import {
  useAddWatch,
  useDeleteWatch,
  useUpdateWatch,
  useWatchDone,
  useWatchReopen,
} from '@/lib/api';
import { fczk, fdate, fmoney, fpct, showsZero, signed } from '@/lib/format';
import { buildPositions } from '@/lib/portfolio';
import { ACTION_LABEL, type WatchRow, watchRows } from '@/lib/watchlist';
import { InlineField } from '../tx/InlineField';
import { Panel } from '../widgets';

const ACTIONS = Object.keys(ACTION_LABEL) as WatchAction[];
const fnum = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 4 });
const iconBtn =
  'rounded p-1 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-blue';

function DayChange({ v }: { v?: number }) {
  if (v === undefined) return <span className="text-muted-foreground">—</span>;
  const shown = fpct(v);
  const tone = showsZero(shown) ? '' : v > 0 ? 'text-green' : 'text-red';
  return <span className={tone}>{signed(shown, v)}</span>;
}

function Name({ r }: { r: WatchRow }) {
  return (
    <td className="py-1.5 pr-3">
      <span className="inline-flex items-center gap-1.5">
        <span className="font-medium">{r.item.symbol}</span>
        <a
          href={`https://finance.yahoo.com/quote/${encodeURIComponent(r.item.symbol)}/`}
          target="_blank"
          rel="noreferrer"
          aria-label={`${r.item.symbol} na Yahoo Finance`}
          className={iconBtn}
        >
          <ExternalLink className="size-3" />
        </a>
      </span>
      {r.name && <span className="block max-w-48 truncate text-[11px] text-muted-foreground">{r.name}</span>}
      {r.sector && <span className="block text-[11px] text-muted-foreground">{r.sector}</span>}
    </td>
  );
}

function Note({ id, note }: { id: number; note: string }) {
  const update = useUpdateWatch();
  return (
    <InlineField
      type="text"
      value={note}
      label="Poznámka"
      tabbable
      className="whitespace-normal"
      display={note || <span className="text-muted-foreground">přidat poznámku</span>}
      onCommit={(raw) => {
        const next = raw.trim();
        if (next.length > 2000) return 'Poznámka je moc dlouhá.';
        if (next !== note) update.mutate({ id, patch: { note: next } });
        return null;
      }}
    />
  );
}

function OpenRow({ r }: { r: WatchRow }) {
  const update = useUpdateWatch();
  const done = useWatchDone();
  const remove = useDeleteWatch();
  const { item } = r;
  return (
    <tr className="border-b border-separator/60 align-top">
      <Name r={r} />
      <td className="num py-1.5 whitespace-nowrap">
        {r.price === undefined ? '—' : fmoney(r.price, r.currency ?? '')}
        <span className="block text-[11px]">
          <DayChange v={r.dayChange} />
        </span>
      </td>
      <td className="py-1.5 pl-3 whitespace-nowrap">
        {r.heldQty > 0 ? (
          <>
            Držím {fnum.format(r.heldQty)} ks
            {r.heldValue !== undefined && (
              <span className="block text-[11px] text-muted-foreground">{fczk(r.heldValue)}</span>
            )}
          </>
        ) : (
          <span className="text-muted-foreground">Nedržím</span>
        )}
      </td>
      <td className="py-1.5 pl-3">
        <span className="inline-flex items-center gap-1">
          <NativeSelect
            aria-label={`Akce pro ${item.symbol}`}
            className="h-8 w-28"
            value={item.action}
            onChange={(e) => update.mutate({ id: item.id, patch: { action: e.target.value as WatchAction } })}
          >
            {ACTIONS.map((a) => (
              <option key={a} value={a}>
                {ACTION_LABEL[a]}
              </option>
            ))}
          </NativeSelect>
          {r.warn && (
            <Hint content="Tuhle akcii nedržíš.">
              <span tabIndex={0} className="text-orange outline-none" aria-label="Tuhle akcii nedržíš.">
                <TriangleAlert className="size-4" />
              </span>
            </Hint>
          )}
        </span>
      </td>
      <td className="min-w-56 py-1.5 pl-3">
        <Note id={item.id} note={item.note} />
      </td>
      <td className="py-1.5 pl-3 whitespace-nowrap">
        <span className="inline-flex items-center gap-0.5">
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            onClick={() => update.mutate({ id: item.id, patch: { active: !item.active } })}
          >
            {item.active ? 'Do pasivních' : 'Do aktivních'}
          </Button>
          <Hint content="Hotovo: přesunout do historie s dnešní cenou">
            <button type="button" className={iconBtn} aria-label="Hotovo" onClick={() => done.mutate(item.id)}>
              <Check className="size-4" />
            </button>
          </Hint>
          <Hint content="Smazat">
            <button
              type="button"
              className={iconBtn}
              aria-label="Smazat"
              onClick={() => {
                if (confirm(`Smazat ${item.symbol} z watchlistu?`)) remove.mutate(item.id);
              }}
            >
              <Trash2 className="size-4" />
            </button>
          </Hint>
        </span>
      </td>
    </tr>
  );
}

function DoneRow({ r }: { r: WatchRow }) {
  const reopen = useWatchReopen();
  const remove = useDeleteWatch();
  const { item } = r;
  return (
    <tr className="border-b border-separator/60 align-top text-muted-foreground">
      <Name r={r} />
      <td className="py-1.5 pl-3 whitespace-nowrap">{ACTION_LABEL[item.action]}</td>
      <td className="py-1.5 pl-3 whitespace-nowrap tabular-nums">{item.doneAt && fdate(item.doneAt)}</td>
      <td className="num py-1.5 whitespace-nowrap">
        {item.donePrice === null ? '—' : fmoney(item.donePrice, item.doneCurrency ?? '')}
      </td>
      <td className="min-w-56 py-1.5 pl-3">{item.note}</td>
      <td className="py-1.5 pl-3 whitespace-nowrap">
        <span className="inline-flex items-center gap-0.5">
          <Hint content="Vrátit mezi otevřené">
            <button type="button" className={iconBtn} aria-label="Vrátit" onClick={() => reopen.mutate(item.id)}>
              <RotateCcw className="size-4" />
            </button>
          </Hint>
          <Hint content="Smazat">
            <button
              type="button"
              className={iconBtn}
              aria-label="Smazat"
              onClick={() => {
                if (confirm(`Smazat ${item.symbol} z historie?`)) remove.mutate(item.id);
              }}
            >
              <Trash2 className="size-4" />
            </button>
          </Hint>
        </span>
      </td>
    </tr>
  );
}

const OPEN_HEAD = ['Akcie', 'Cena', 'Držím', 'Akce', 'Poznámka', ''];
const DONE_HEAD = ['Akcie', 'Akce', 'Hotovo', 'Cena', 'Poznámka', ''];

function Head({ cols }: { cols: string[] }) {
  return (
    <thead>
      <tr className="text-xs text-muted-foreground">
        {cols.map((h, i) => (
          <th
            key={h || i}
            className={`pb-1.5 font-medium ${h === 'Cena' ? 'text-right' : 'text-left'} ${i ? 'pl-3' : ''}`}
          >
            {h}
          </th>
        ))}
      </tr>
    </thead>
  );
}

function OpenList({ title, rows }: { title: string; rows: WatchRow[] }) {
  if (rows.length === 0) return null;
  return (
    <Panel title={title} aside={rows.length}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <Head cols={OPEN_HEAD} />
          <tbody>
            {rows.map((r) => (
              <OpenRow key={r.item.id} r={r} />
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function AddForm() {
  const add = useAddWatch();
  const [input, setInput] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    add.mutate(input, { onSuccess: () => setInput('') });
  };
  return (
    <form onSubmit={submit} className="flex gap-2">
      <Input
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="Odkaz z Yahoo Finance nebo ticker"
        aria-label="Odkaz z Yahoo Finance nebo ticker"
        className="h-9"
      />
      <Button type="submit" size="sm" className="h-9" disabled={add.isPending || !input.trim()}>
        {add.isPending ? 'Hledám…' : 'Přidat'}
      </Button>
    </form>
  );
}

/** The Watchlist tab: stocks to act on (Aktivní) or keep in mind (Pasivní), and the finished ones (Hotovo). */
export function WatchlistTab({ data, asOf, today }: { data: PortfolioData; asOf: string; today: string }) {
  const { open } = buildPositions(data, asOf, today);
  const { active, passive, done } = watchRows(data.watchlist ?? [], open, data.quotes, data.profiles ?? {});
  const [doneOpen, setDoneOpen] = useState(false);
  return (
    <div className="space-y-2.5">
      <AddForm />
      {active.length + passive.length === 0 && (
        <p className="px-1 py-6 text-center text-sm text-muted-foreground">
          Zatím nic. Vlož odkaz z Yahoo Finance.
        </p>
      )}
      <OpenList title="Aktivní" rows={active} />
      <OpenList title="Pasivní" rows={passive} />
      {done.length > 0 && (
        <Collapsible open={doneOpen} onOpenChange={setDoneOpen}>
          <Panel
            title={
              <CollapsibleTrigger className="inline-flex items-center gap-1 outline-none">
                <ChevronRight className={`size-4 transition-transform ${doneOpen ? 'rotate-90' : ''}`} />
                Hotovo
              </CollapsibleTrigger>
            }
            aside={done.length}
          >
            <CollapsibleContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <Head cols={DONE_HEAD} />
                  <tbody>
                    {done.map((r) => (
                      <DoneRow key={r.item.id} r={r} />
                    ))}
                  </tbody>
                </table>
              </div>
            </CollapsibleContent>
          </Panel>
        </Collapsible>
      )}
    </div>
  );
}
