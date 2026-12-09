import { BellRing, Check, FileText, ChevronRight, ChevronsDown, ChevronsUp, ExternalLink, GripVertical, RotateCcw, Trash2, TriangleAlert } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { type ComponentProps, type DragEvent, type FormEvent, type KeyboardEvent, useState } from 'react';
import type { PortfolioData, WatchAction } from '../../../shared/types';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Hint } from '@/components/ui/hint';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import {
  useAnalyses,
  useAddWatch,
  useDeleteWatch,
  useReorderWatch,
  useSaveWatchNotes,
  useUpdateWatch,
  useWatchDone,
  useWatchReopen,
} from '@/lib/api';
import { fczk, fdate, fmoney, fpct, fqty, showsZero, signed } from '@/lib/format';
import { useToday } from '@/lib/year';
import { VERDICT_TEXT } from '@/lib/analysis';
import { cn } from '@/lib/utils';
import { ACTION_LABEL, type WatchRow, watchlistView } from '@/lib/watchlist';
import { parseNumber } from '@/lib/txEdit';
import { InlineField } from '../tx/InlineField';
import { Panel } from '../widgets';

const ACTIONS = Object.keys(ACTION_LABEL) as WatchAction[];
/** the price is this close to the watched one or closer (either side): the row is marked */
const NEAR = 0.03;
const iconBtn =
  'rounded p-1 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-blue';

/** A signed % in green or red (a dash when unknown). */
function SignedPct({ v }: { v?: number }) {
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
        <AnalysisLink symbol={r.item.symbol} />
      </span>
      {r.name && <span className="block max-w-48 truncate text-[11px] text-muted-foreground">{r.name}</span>}
      {r.sector && <span className="block text-[11px] text-muted-foreground">{r.sector}</span>}
    </td>
  );
}

/** The latest /stock-analysis report of the symbol, as its verdict; a click opens the report. */
function AnalysisLink({ symbol }: { symbol: string }) {
  const a = useAnalyses().find((x) => x.symbol === symbol);
  if (!a) return null;
  return (
    <Hint
      title={`${a.verdict} · analýza ${fdate(a.date)}`}
      content={
        <span className="block space-y-1">
          <span className="block">{a.summary.replace(/\*\*/g, '')}</span>
          {a.buyPrice !== null && (
            <span className="block text-muted-foreground">
              Kupovat pod {fmoney(a.buyPrice, a.currency)}
              {a.entryCeiling !== null && ` · strop ${fmoney(a.entryCeiling, a.currency)}`}
            </span>
          )}
        </span>
      }
    >
      <Link
        to="/analyza/$symbol"
        params={{ symbol }}
        aria-label={`Analýza ${symbol}: ${a.verdict}`}
        className={cn(iconBtn, VERDICT_TEXT[a.verdict], 'hover:brightness-125')}
      >
        <FileText className="size-3.5" />
      </Link>
    </Hint>
  );
}

const gainTone = (n?: number) => (n === undefined || n === 0 ? '' : n > 0 ? 'text-green' : 'text-red');
const lotu = (n: number) => `${n} ${n === 1 ? 'lot' : n >= 2 && n <= 4 ? 'loty' : 'lotů'}`;

/** The hint on the average price: shares, lots, gain, when they were bought, and a way to the trades. */
function HeldDetail({ r }: { r: WatchRow }) {
  const last = r.buys.at(-1);
  const year = last ? Number(last.slice(0, 4)) : undefined;
  const thisYear = useToday().getFullYear();
  return (
    <span className="block space-y-1">
      {r.heldAvg !== undefined && (
        <span className="block font-medium">Ø {fmoney(r.heldAvg, r.heldCurrency ?? '')}</span>
      )}
      {r.heldValueCcy !== undefined && (
        <span className="block">Hodnota {fmoney(r.heldValueCcy, r.heldCurrency ?? '')}</span>
      )}
      <span className="block">
        {fqty(r.heldQty)} ks · {lotu(r.buys.length)}
      </span>
      {r.heldGain !== undefined && (
        <span className="block">
          Zisk <span className={gainTone(r.heldGain)}>{signed(fczk(r.heldGain), r.heldGain)}</span>
          {r.heldGainPct !== undefined && (
            <span className={gainTone(r.heldGainPct)}> · {signed(fpct(r.heldGainPct), r.heldGainPct)}</span>
          )}
        </span>
      )}
      {r.buys.length > 0 && (
        <span className="block text-muted-foreground">Nákupy: {r.buys.map(fdate).join(', ')}</span>
      )}
      {r.sells.length > 0 && (
        <span className="block text-muted-foreground">Prodeje: {r.sells.map(fdate).join(', ')}</span>
      )}
      <Link
        to="/portfolio"
        search={(s) => ({
          ...s,
          view: 'obchody' as const,
          symbol: r.item.symbol,
          year: year === undefined || year === thisYear ? undefined : year,
        })}
        className="block text-blue hover:underline"
      >
        Obchody {r.item.symbol}
        {year !== undefined && year !== thisYear ? ` (${year})` : ''} →
      </Link>
      {/* Přehled, with this stock's row in Pozice highlighted and scrolled to */}
      <Link
        to="/portfolio"
        search={(s) => ({ ...s, view: undefined, symbol: undefined, year: undefined, pozice: r.item.symbol })}
        className="block text-blue hover:underline"
      >
        Pozice {r.item.symbol} →
      </Link>
    </span>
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

/** The ranked list's drag handle: drag the row, or focus it and use ↑ ↓. */
interface Rank {
  n: number;
  total: number;
  /** -1 up, +1 down */
  move: (by: -1 | 1) => void;
  /** the row may be dragged while the handle is held */
  arm: (on: boolean) => void;
  /** a drop here lands above (before) or below (after) this row */
  dropAt?: 'before' | 'after';
}

function RankCell({ symbol, rank }: { symbol: string; rank: Rank }) {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    if (e.key === 'ArrowUp' && rank.n > 1) rank.move(-1);
    if (e.key === 'ArrowDown' && rank.n < rank.total) rank.move(1);
  };
  return (
    <td className="w-0 py-1.5 pr-2 whitespace-nowrap">
      <span className="inline-flex items-center gap-0.5">
        <button
          type="button"
          aria-label={`Priorita ${symbol}: ${rank.n} z ${rank.total}. Přesuň šipkami nahoru a dolů.`}
          className={`${iconBtn} -ml-1 cursor-grab active:cursor-grabbing`}
          onPointerDown={() => rank.arm(true)}
          onPointerUp={() => rank.arm(false)}
          onKeyDown={onKeyDown}
        >
          <GripVertical className="size-4" />
        </button>
        <span className="min-w-4 text-right text-muted-foreground tabular-nums">{rank.n}</span>
      </span>
    </td>
  );
}

/** The price to act at, typed in by hand; under it, how far today's price is from it. Empty clears it. */
function Target({ r }: { r: WatchRow }) {
  const update = useUpdateWatch();
  const { item } = r;
  const target = item.targetPrice;
  const gap = target !== null && r.price !== undefined && r.price > 0 ? target / r.price - 1 : undefined;
  // compared as shown (one decimal of a %): a gap that reads 3,0 % counts
  const near = gap !== undefined && Math.round(Math.abs(gap) * 1000) <= Math.round(NEAR * 1000);
  return (
    <td className="num py-1.5 pr-2 pl-3 whitespace-nowrap">
      <InlineField
        type="amount"
        tabbable
        label={`Hlídaná cena ${item.symbol}`}
        value={target === null ? '' : String(target).replace('.', ',')}
        className="text-right"
        display={
          target === null ? (
            <span className="text-muted-foreground">nastavit</span>
          ) : (
            fmoney(target, r.currency ?? '')
          )
        }
        onCommit={(raw) => {
          const text = raw.replace(/US\$|[$€£]/g, '').trim();
          if (text === '') {
            if (target !== null) update.mutate({ id: item.id, patch: { targetPrice: null } });
            return null;
          }
          const n = parseNumber(text);
          if (n === null || !(n > 0)) return 'Zadej kladné číslo.';
          if (n !== target) update.mutate({ id: item.id, patch: { targetPrice: n } });
          return null;
        }}
      />
      {gap !== undefined && (
        <Hint
          content={
            near
              ? `Cena je nejvýš ${fpct(NEAR)} od hlídané ceny`
              : 'O kolik se cena musí pohnout k hlídané ceně'
          }
        >
          <span
            tabIndex={0}
            className={`flex items-center justify-end gap-1 text-[11px] outline-none ${near ? 'font-medium text-orange' : 'text-muted-foreground'}`}
          >
            {near && <BellRing aria-label="Blízko hlídané ceny" className="size-3" />}
            {signed(fpct(gap), gap)}
          </span>
        </Hint>
      )}
    </td>
  );
}

function OpenRow({
  r,
  rank,
  drag,
}: {
  r: WatchRow;
  rank?: Rank;
  drag?: Pick<
    ComponentProps<'tr'>,
    'draggable' | 'onDragStart' | 'onDragOver' | 'onDragLeave' | 'onDrop' | 'onDragEnd'
  >;
}) {
  const update = useUpdateWatch();
  const done = useWatchDone();
  const remove = useDeleteWatch();
  const { item } = r;
  const line =
    rank?.dropAt === 'before'
      ? 'shadow-[inset_0_2px_0_var(--color-blue)]'
      : rank?.dropAt === 'after'
        ? 'shadow-[inset_0_-2px_0_var(--color-blue)]'
        : '';
  return (
    <tr className={`border-b border-separator/60 align-top ${line}`} {...drag}>
      {rank && <RankCell symbol={item.symbol} rank={rank} />}
      <Name r={r} />
      <td className="num py-1.5 whitespace-nowrap">
        {r.price === undefined ? '—' : fmoney(r.price, r.currency ?? '')}
        {/* held stocks: the price against the average buy price */}
        {r.vsAvg !== undefined && (
          <Hint content="Oproti průměrné ceně">
            <span tabIndex={0} className="block text-[11px] outline-none">
              <SignedPct v={r.vsAvg} />
            </span>
          </Hint>
        )}
      </td>
      <Target r={r} />
      <td className="py-1.5 pl-3 whitespace-nowrap">
        {r.heldQty > 0 ? (
          <>
            <Hint content={<HeldDetail r={r} />}>
              <span tabIndex={0} className="outline-none">
                Ø {r.heldAvg === undefined ? '—' : fmoney(r.heldAvg, r.heldCurrency ?? '')}
              </span>
            </Hint>
            {r.heldValue !== undefined && (
              <span className="block text-[11px] text-muted-foreground">{fczk(r.heldValue)}</span>
            )}
          </>
        ) : (
          <span className="text-muted-foreground" aria-label="Nedržím">—</span>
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
          <Hint content={item.active ? 'Přesunout do pasivních' : 'Přesunout do aktivních'}>
            <button
              type="button"
              className={iconBtn}
              aria-label={item.active ? 'Do pasivních' : 'Do aktivních'}
              onClick={() => update.mutate({ id: item.id, patch: { active: !item.active } })}
            >
              {item.active ? <ChevronsDown className="size-4" /> : <ChevronsUp className="size-4" />}
            </button>
          </Hint>
          <Hint content="Hotovo: přesunout do historie s dnešní cenou">
            <button
              type="button"
              className={iconBtn}
              aria-label="Hotovo"
              onClick={() => done.mutate(item.id)}
            >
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
            <button
              type="button"
              className={iconBtn}
              aria-label="Vrátit"
              onClick={() => reopen.mutate(item.id)}
            >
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

const OPEN_HEAD = ['Akcie', 'Cena', 'Hlídaná cena', 'Držím', 'Akce', 'Poznámka', ''];
const DONE_HEAD = ['Akcie', 'Akce', 'Hotovo', 'Cena', 'Poznámka', ''];

function Head({ cols }: { cols: string[] }) {
  return (
    <thead>
      <tr className="text-xs text-muted-foreground">
        {cols.map((h, i) => (
          <th
            key={h || i}
            className={`pb-1.5 font-medium ${h === 'Cena' || h === 'Hlídaná cena' ? 'text-right' : 'text-left'} ${i && cols[i - 1] !== '#' ? 'pl-3' : ''} ${h === '#' ? 'pr-2 text-right' : ''}`}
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

/** `ids` with `id` moved to `to` (an index in the list without it). */
const moveTo = (ids: number[], id: number, to: number): number[] => {
  const rest = ids.filter((x) => x !== id);
  return [...rest.slice(0, to), id, ...rest.slice(to)];
};

/**
 * The Aktivní list, in priority order: the higher, the sooner to act. Rows are dragged by their handle
 * (or moved with ↑ ↓ on it); the new order shows at once and is saved.
 */
function RankedList({ title, rows }: { title: string; rows: WatchRow[] }) {
  const reorder = useReorderWatch();
  // the order just set here, shown until the server's data catches up with it
  const [pending, setPending] = useState<number[] | null>(null);
  const [armed, setArmed] = useState<number | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const [over, setOver] = useState<{ id: number; at: 'before' | 'after' } | null>(null);
  if (rows.length === 0) return null;

  const serverIds = rows.map((r) => r.item.id);
  const live =
    pending && pending.length === serverIds.length && pending.every((id) => serverIds.includes(id))
      ? pending
      : serverIds;
  if (pending && live === pending && pending.every((id, i) => id === serverIds[i])) setPending(null);
  const byId = new Map(rows.map((r) => [r.item.id, r]));
  const ordered = live.map((id) => byId.get(id)).filter((r): r is WatchRow => r !== undefined);

  const commit = (next: number[]) => {
    if (next.every((id, i) => id === live[i])) return;
    setPending(next);
    reorder.mutate(next, { onError: () => setPending(null) });
  };
  const end = () => {
    setArmed(null);
    setDragged(null);
    setOver(null);
  };

  return (
    <Panel title={title} aside={rows.length}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <Head cols={['#', ...OPEN_HEAD]} />
          <tbody>
            {ordered.map((r, i) => {
              const id = r.item.id;
              return (
                <OpenRow
                  key={id}
                  r={r}
                  rank={{
                    n: i + 1,
                    total: ordered.length,
                    move: (by) => commit(moveTo(live, id, i + by)),
                    arm: (on) => setArmed(on ? id : null),
                    dropAt: dragged !== null && dragged !== id && over?.id === id ? over.at : undefined,
                  }}
                  drag={{
                    draggable: armed === id,
                    onDragStart: (e: DragEvent) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', r.item.symbol);
                      setDragged(id);
                    },
                    onDragOver: (e: DragEvent<HTMLTableRowElement>) => {
                      if (dragged === null) return;
                      e.preventDefault();
                      const box = e.currentTarget.getBoundingClientRect();
                      const at = e.clientY < box.top + box.height / 2 ? 'before' : 'after';
                      if (over?.id !== id || over.at !== at) setOver({ id, at });
                    },
                    onDragLeave: () => {
                      if (over?.id === id) setOver(null);
                    },
                    onDrop: (e: DragEvent) => {
                      e.preventDefault();
                      if (dragged !== null && over && dragged !== over.id) {
                        const rest = live.filter((x) => x !== dragged);
                        const target = rest.indexOf(over.id);
                        commit(moveTo(live, dragged, over.at === 'before' ? target : target + 1));
                      }
                      end();
                    },
                    onDragEnd: end,
                  }}
                />
              );
            })}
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

/** Free text for broader ideas (a theme, not one company); saved when the box loses focus. */
function Ideas({ saved }: { saved: string }) {
  const save = useSaveWatchNotes();
  const [text, setText] = useState(saved);
  return (
    <Panel title="Poznámky" aside={save.isPending ? 'Ukládám…' : undefined}>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text !== saved) save.mutate(text);
        }}
        aria-label="Poznámky"
        placeholder="Širší nápady, ne konkrétní firmy – např. firmy na solid-state baterie"
        // one surface with the panel: no box of its own, the text sits on the card
        className="mt-5 mb-2 block min-h-64 w-full resize-y border-0 bg-transparent p-0 text-sm outline-none placeholder:text-muted-foreground"
      />
    </Panel>
  );
}

/** The Watchlist tab: stocks to act on (Aktivní) or keep in mind (Pasivní), and the finished ones (Hotovo). */
export function WatchlistTab({ data, today }: { data: PortfolioData; today: string }) {
  const { active, passive, done } = watchlistView(data, today);
  const [doneOpen, setDoneOpen] = useState(false);
  return (
    // the lists on the left, the ideas note on the right (under them on a phone)
    <div className="grid items-start gap-2.5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-2.5">
        <AddForm />
        {active.length + passive.length === 0 && (
          <p className="px-1 py-6 text-center text-sm text-muted-foreground">
            Zatím nic. Vlož odkaz z Yahoo Finance.
          </p>
        )}
        <RankedList title="Aktivní" rows={active} />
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
      <Ideas saved={data.watchlistNotes ?? ''} />
    </div>
  );
}
