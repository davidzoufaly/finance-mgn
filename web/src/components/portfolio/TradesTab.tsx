import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import { type ComponentProps, type FormEvent, useMemo, useState } from 'react';
import type { Broker, PortfolioData } from '../../../shared/types.ts';
import { NativeSelect } from '@/components/ui/native-select';
import { fczk, fdate, fmoney, signed } from '@/lib/format';
import { Hint } from '@/components/ui/hint';
import { useAddCash, useDeleteCash } from '@/lib/api';
import { buildPositions, cashInCzk } from '@/lib/portfolio';
import { Empty, Panel } from '../widgets';
import { BUY, ring, SELL } from './tradeColors';

/** "Přidat ručně": a dividend paid outside the brokers (e.g. ČEZ through its paying agent), in Kč. */
function AddCash({ year }: { year: number }) {
  const add = useAddCash();
  const [open, setOpen] = useState(false);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const amount = Number(
      String(f.get('amount') ?? '')
        .replace(/\s/g, '')
        .replace(',', '.'),
    );
    add.mutate(
      {
        date: String(f.get('date')),
        symbol: String(f.get('symbol')),
        amount,
        note: String(f.get('note') ?? ''),
      },
      { onSuccess: () => setOpen(false) },
    );
  };
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-normal transition-colors hover:bg-raised hover:text-foreground"
      >
        <Plus className="size-3.5" /> Přidat dividendu ručně
      </button>
    );
  const field =
    'rounded-md bg-raised px-2 py-1 text-xs font-normal text-foreground outline-none focus-visible:ring-2 focus-visible:ring-blue';
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-1.5">
      <input
        name="date"
        type="date"
        required
        defaultValue={`${year}-01-01`}
        aria-label="Datum"
        className={`${field} [color-scheme:dark]`}
      />
      <input name="symbol" required placeholder="CEZ.PR" aria-label="Symbol" className={`${field} w-24`} />
      <input
        name="amount"
        required
        inputMode="decimal"
        placeholder="Kč"
        aria-label="Částka v Kč"
        className={`${field} w-24`}
      />
      <input name="note" placeholder="poznámka" aria-label="Poznámka" className={`${field} w-40`} />
      <button
        type="submit"
        disabled={add.isPending}
        className="rounded-full bg-blue px-2.5 py-1 text-xs font-medium text-white"
      >
        Uložit
      </button>
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="px-1.5 text-xs font-normal hover:text-foreground"
      >
        Zrušit
      </button>
    </form>
  );
}

function DeleteCash({ id, date }: { id: number; date: string }) {
  const del = useDeleteCash();
  return (
    <button
      type="button"
      aria-label={`Smazat ruční řádek z ${fdate(date)}`}
      onClick={() => confirm(`Smazat ručně přidaný řádek z ${fdate(date)}?`) && del.mutate(id)}
      className="rounded-md p-1 text-muted-foreground hover:text-red"
    >
      <Trash2 className="size-3.5" />
    </button>
  );
}

const CASH_LABEL = { dividend: 'dividenda', tax: 'daň', fee: 'poplatek', other: 'kompenzace' } as const;
const fnum = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 4 });
const toneOf = (n: number | undefined) =>
  n === undefined || !Number.isFinite(n) ? '' : n > 0 ? 'text-green' : n < 0 ? 'text-red' : '';
const sum = (xs: (number | undefined)[]) =>
  xs.reduce<number>((a, x) => (x !== undefined && Number.isFinite(x) ? a + x : a), 0);

type SortKey = 'date' | 'symbol' | 'broker' | 'type' | 'quantity' | 'czk' | 'fee' | 'realized';
/** the columns; prices are in each stock's own currency, so they don't sort (no `sort`) */
const HEAD: { label: string; sort?: SortKey }[] = [
  { label: 'Datum', sort: 'date' },
  { label: 'Symbol', sort: 'symbol' },
  { label: 'Broker', sort: 'broker' },
  { label: 'Typ', sort: 'type' },
  { label: 'ks', sort: 'quantity' },
  { label: 'Cena' },
  { label: 'Kč', sort: 'czk' },
  { label: 'Poplatek', sort: 'fee' },
  { label: 'Realizováno', sort: 'realized' },
];
const TEXT_KEYS: SortKey[] = ['symbol', 'broker', 'type'];

/** Sorts rows by what `get` reads for a column; rows without it go last either way. Stable, so ties keep the newest-first order. */
function sortRows<T>(rows: T[], get: (r: T) => string | number | undefined, desc: boolean) {
  return rows.toSorted((a, b) => {
    const x = get(a);
    const y = get(b);
    const okX = typeof x === 'string' ? x !== '' : typeof x === 'number' && Number.isFinite(x);
    const okY = typeof y === 'string' ? y !== '' : typeof y === 'number' && Number.isFinite(y);
    if (!okX || !okY) return okX ? -1 : okY ? 1 : 0;
    const c = typeof x === 'string' ? x.localeCompare(String(y), 'cs') : (x as number) - (y as number);
    return desc ? -c : c;
  });
}

/** A filter <select> with its own chevron, inset like the Radix select triggers on Transakce (12 px from the edge). */
function FilterSelect(props: ComponentProps<typeof NativeSelect>) {
  return (
    <span className="relative inline-flex">
      <NativeSelect {...props} className="h-7 w-auto cursor-pointer appearance-none pr-8 pl-3 text-xs" />
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 opacity-50"
      />
    </span>
  );
}

/** The Obchody tab: the year's trades, dividends, taxes and fees in one list, newest first, with filters and totals. */
export function TradesTab({
  data,
  asOf,
  today,
  year,
}: { data: PortfolioData; asOf: string; today: string; year: number }) {
  const [symbol, setSymbol] = useState('');
  const [broker, setBroker] = useState<'' | Broker>('');
  // row types switched off by the toggles: buy / sell, and the cash kinds
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const toggleType = (k: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  // realized gains need every earlier trade, so rows come from the positions on `asOf`
  const yearRows = useMemo(() => {
    const pos = buildPositions(data, asOf, today);
    return (
      [...pos.open, ...pos.closed]
        .flatMap((p) => p.trades)
        .filter((t) => t.date.startsWith(`${year}-`))
        // newest first; within a day by time (the save order of T212 fills is newest first)
        .toSorted(
          (a, b) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? '') || b.id - a.id,
        )
    );
  }, [data, asOf, today, year]);
  // dividends, their taxes and fees of the year, newest first
  const yearCash = useMemo(
    () =>
      cashInCzk(data, `${year}-12-31`)
        .filter((c) => c.date.startsWith(`${year}-`))
        .toReversed(),
    [data, year],
  );
  const symbols = useMemo(
    () =>
      [
        ...new Set([...yearRows.map((t) => t.symbol), ...yearCash.map((c) => c.symbol).filter(Boolean)]),
      ].toSorted(),
    [yearRows, yearCash],
  );
  const pick = (x: { symbol: string; broker: Broker }) =>
    (!symbol || x.symbol === symbol) && (!broker || x.broker === broker);
  // newest first until a header is clicked; a second click flips the order
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'date', desc: true });
  const sortBy = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: !TEXT_KEYS.includes(key) }));
  const rows = yearRows.filter((t) => pick(t) && !hidden.has(t.side));
  const cashRows = yearCash.filter((c) => pick(c) && !hidden.has(c.kind));
  // trades and cash in one list: newest first (a day's trades before its cash), until a header is clicked;
  // cash rows have no shares, fee or realized gain, so they go last when sorting by those
  const merged = sortRows(
    [...rows.map((t) => ({ trade: t }) as const), ...cashRows.map((c) => ({ cash: c }) as const)].toSorted(
      (x, y) =>
        ('trade' in y ? y.trade.date : y.cash.date).localeCompare('trade' in x ? x.trade.date : x.cash.date),
    ),
    (r) => {
      if ('cash' in r) {
        const c = r.cash;
        return (
          {
            date: c.date,
            symbol: c.symbol,
            broker: c.broker,
            type: CASH_LABEL[c.kind],
            czk: c.amountCzk,
          } as Partial<Record<SortKey, string | number>>
        )[sort.key];
      }
      const t = r.trade;
      return {
        date: t.date,
        symbol: t.symbol,
        broker: t.broker,
        type: t.side === 'buy' ? 'nákup' : 'prodej',
        quantity: t.quantity,
        czk: t.amountCzk,
        fee: t.fee ? t.feeCzk : undefined,
        realized: t.realizedCzk,
      }[sort.key];
    },
    sort.desc,
  );
  const income = sum(cashRows.map((c) => c.amountCzk));

  const typeToggles = {
    trades: (
      [
        ['buy', 'nákup', BUY],
        ['sell', 'prodej', SELL],
      ] as const
    ).filter(([k]) => yearRows.some((t) => t.side === k)),
    cash: (Object.keys(CASH_LABEL) as (keyof typeof CASH_LABEL)[])
      .filter((k) => yearCash.some((c) => c.kind === k))
      .map((k) => [k, CASH_LABEL[k], undefined] as const),
  };

  if (yearRows.length === 0 && yearCash.length === 0) return <Empty title={`V roce ${year} žádné obchody`} />;
  const bought = sum(rows.filter((t) => t.side === 'buy').map((t) => t.amountCzk));
  const sold = sum(rows.filter((t) => t.side === 'sell').map((t) => t.amountCzk));
  const fees = sum(rows.map((t) => t.feeCzk));
  const realized = sum(rows.map((t) => t.realizedCzk));

  return (
    <Panel
      title={`Obchody ${year}`}
      aside={
        <span className="flex flex-wrap items-center justify-end gap-2">
          {/* trades: nákup / prodej; then the cash kinds the year has (dividenda, daň, …) */}
          {[typeToggles.trades, typeToggles.cash].map(
            (group, gi) =>
              group.length > 0 && (
                <span
                  key={gi}
                  role="group"
                  aria-label={gi ? 'Typ plateb' : 'Typ obchodů'}
                  className="flex items-center gap-1"
                >
                  {group.map(([k, label, color]) => {
                    const on = !hidden.has(k);
                    return (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleType(k)}
                        className={`h-7 rounded-md border border-input px-2.5 text-xs outline-none transition-opacity hover:bg-raised/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30 ${color ? 'inline-flex items-center gap-1.5' : 'text-muted-foreground'} ${on ? '' : 'line-through opacity-45'}`}
                      >
                        {color && ring(color)}
                        {label}
                      </button>
                    );
                  })}
                </span>
              ),
          )}
          <FilterSelect aria-label="Symbol" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
            <option value="">Všechny symboly</option>
            {symbols.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect
            aria-label="Broker"
            value={broker}
            onChange={(e) => setBroker(e.target.value as '' | Broker)}
          >
            <option value="">Všichni brokeři</option>
            <option value="fio">Fio</option>
            <option value="t212">T212</option>
          </FilterSelect>
        </span>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              {HEAD.map((h, i) => {
                const active = h.sort === sort.key;
                return (
                  <th
                    key={h.label}
                    aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : undefined}
                    className={`py-1.5 font-medium ${i < 4 ? 'text-left' : 'num'}`}
                  >
                    {h.sort ? (
                      <button
                        type="button"
                        onClick={() => h.sort && sortBy(h.sort)}
                        className={`inline-flex items-center gap-0.5 rounded-md outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-blue ${active ? 'text-foreground' : ''}`}
                      >
                        {h.label}
                        <span aria-hidden className={active ? '' : 'opacity-0'}>
                          {active && !sort.desc ? '↑' : '↓'}
                        </span>
                      </button>
                    ) : (
                      h.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {merged.map((r) => {
              if ('trade' in r) {
                const t = r.trade;
                return (
                  <tr key={t.id} className="border-b border-separator/60">
                    <td className="py-1.5 pr-3 tabular-nums">{fdate(t.date)}</td>
                    <td className="py-1.5 pr-3 font-medium">{t.symbol}</td>
                    <td className="py-1.5 pr-3 text-muted-foreground">
                      {t.broker === 'fio' ? 'Fio' : 'T212'}
                    </td>
                    <td className="py-1.5 pr-3" style={{ color: t.side === 'buy' ? BUY : SELL }}>
                      {t.side === 'buy' ? 'nákup' : 'prodej'}
                    </td>
                    <td className="num py-1.5">{fnum.format(t.quantity)}</td>
                    <td className="num py-1.5">{fmoney(t.price, t.currency)}</td>
                    <td className="num py-1.5">{fczk(t.amountCzk)}</td>
                    <td className="num py-1.5">
                      {t.fee ? fczk(t.feeCzk) : ''}
                      {t.fee && t.feeEstimated ? (
                        <span className="ml-1 text-[11px] text-muted-foreground">odhad</span>
                      ) : null}
                    </td>
                    <td className={`num py-1.5 ${toneOf(t.realizedCzk)}`}>
                      {t.realizedCzk !== undefined && Number.isFinite(t.realizedCzk)
                        ? signed(fczk(t.realizedCzk), t.realizedCzk)
                        : ''}
                    </td>
                  </tr>
                );
              }
              const c = r.cash;
              return (
                <tr key={`c${c.id}`} className="border-b border-separator/60">
                  <td className="py-1.5 pr-3 tabular-nums">{fdate(c.date)}</td>
                  <td className="py-1.5 pr-3 font-medium">{c.symbol || '—'}</td>
                  <td className="py-1.5 pr-3 text-muted-foreground">{c.broker === 'fio' ? 'Fio' : 'T212'}</td>
                  <td className="py-1.5 pr-3 text-muted-foreground">
                    {c.note ? (
                      <Hint title={c.note}>
                        <span
                          tabIndex={0}
                          className="underline decoration-dotted underline-offset-4 outline-none"
                        >
                          {CASH_LABEL[c.kind]}
                        </span>
                      </Hint>
                    ) : (
                      CASH_LABEL[c.kind]
                    )}
                    {c.source === 'manual' && <span className="ml-1 text-[11px]">(ručně)</span>}
                  </td>
                  <td className="py-1.5">
                    {c.source === 'manual' && <DeleteCash id={c.id} date={c.date} />}
                  </td>
                  <td className="num py-1.5 text-muted-foreground">{fmoney(c.amount, c.currency)}</td>
                  <td className={`num py-1.5 ${toneOf(c.amountCzk)}`}>
                    {signed(fczk(c.amountCzk), c.amountCzk)}
                  </td>
                  <td />
                  <td />
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-separator text-xs">
              <td colSpan={9} className="pt-2.5 pb-1">
                <span className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                  <span className="text-muted-foreground">
                    <AddCash year={year} />
                  </span>
                  <span className="flex flex-wrap justify-end gap-x-6 gap-y-1 tabular-nums">
                    <span>
                      <span className="text-muted-foreground">Nakoupeno </span>
                      <span className="font-semibold">{fczk(bought)}</span>
                    </span>
                    <span>
                      <span className="text-muted-foreground">Prodáno </span>
                      <span className="font-semibold">{fczk(sold)}</span>
                    </span>
                    <span>
                      <span className="text-muted-foreground">Poplatky </span>
                      <span className="font-semibold">{fczk(fees)}</span>
                    </span>
                    <span>
                      <span className="text-muted-foreground">Dividendy po dani </span>
                      <span className={`font-semibold ${toneOf(income)}`}>
                        {signed(fczk(income), income)}
                      </span>
                    </span>
                    <span>
                      <span className="text-muted-foreground">Realizováno </span>
                      <span className={`font-semibold ${toneOf(realized)}`}>
                        {signed(fczk(realized), realized)}
                      </span>
                    </span>
                  </span>
                </span>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Panel>
  );
}
