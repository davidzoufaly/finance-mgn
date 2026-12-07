import { Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import type { Broker, PortfolioData } from '../../../shared/types.ts';
import { NativeSelect } from '@/components/ui/native-select';
import { fczk, fdate, fmoney, signed } from '@/lib/format';
import { Hint } from '@/components/ui/hint';
import { useAddCash, useDeleteCash } from '@/lib/api';
import { buildPositions, cashInCzk } from '@/lib/portfolio';
import { Empty, Panel } from '../widgets';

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
        <Plus className="size-3.5" /> Přidat ručně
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

/** The Obchody tab: every trade of the year picked in the nav, newest first, with filters and totals. */
export function TradesTab({
  data,
  asOf,
  today,
  year,
}: { data: PortfolioData; asOf: string; today: string; year: number }) {
  const [symbol, setSymbol] = useState('');
  const [broker, setBroker] = useState<'' | Broker>('');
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
  const rows = yearRows.filter(pick);
  const cashRows = yearCash.filter(pick);
  const income = sum(cashRows.map((c) => c.amountCzk));

  if (yearRows.length === 0 && yearCash.length === 0) return <Empty title={`V roce ${year} žádné obchody`} />;
  const bought = sum(rows.filter((t) => t.side === 'buy').map((t) => t.amountCzk));
  const sold = sum(rows.filter((t) => t.side === 'sell').map((t) => t.amountCzk));
  const fees = sum(rows.map((t) => t.feeCzk));
  const realized = sum(rows.map((t) => t.realizedCzk));

  return (
    <Panel
      title={`Obchody ${year}`}
      aside={
        <span className="flex items-center gap-2">
          <NativeSelect
            aria-label="Symbol"
            className="h-7 w-auto text-xs"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
          >
            <option value="">Všechny symboly</option>
            {symbols.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Broker"
            className="h-7 w-auto text-xs"
            value={broker}
            onChange={(e) => setBroker(e.target.value as '' | Broker)}
          >
            <option value="">Všichni brokeři</option>
            <option value="fio">Fio</option>
            <option value="t212">T212</option>
          </NativeSelect>
        </span>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              {['Datum', 'Symbol', 'Broker', 'Typ', 'ks', 'Cena', 'Kč', 'Poplatek', 'Realizováno'].map(
                (h, i) => (
                  <th key={h} className={`py-1.5 font-medium ${i < 4 ? 'text-left' : 'num'}`}>
                    {h}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="border-b border-separator/60">
                <td className="py-1.5 pr-3 tabular-nums">{fdate(t.date)}</td>
                <td className="py-1.5 pr-3 font-medium">{t.symbol}</td>
                <td className="py-1.5 pr-3 text-muted-foreground">{t.broker === 'fio' ? 'Fio' : 'T212'}</td>
                <td className={`py-1.5 pr-3 ${t.side === 'buy' ? 'text-green' : 'text-red'}`}>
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
            ))}
            <tr>
              <th colSpan={9} className="pt-3 pb-1 text-left text-xs font-medium text-muted-foreground">
                <span className="flex items-center gap-3">
                  Dividendy, daně a poplatky
                  <AddCash year={year} />
                </span>
              </th>
            </tr>
            {cashRows.map((c) => (
              <tr key={`c${c.id}`} className="border-b border-separator/60">
                <td className="py-1.5 pr-3 tabular-nums">{fdate(c.date)}</td>
                <td className="py-1.5 pr-3 font-medium">{c.symbol || '—'}</td>
                <td className="py-1.5 pr-3 text-muted-foreground">{c.broker === 'fio' ? 'Fio' : 'T212'}</td>
                <td className="py-1.5 pr-3 text-muted-foreground">
                  {c.note ? (
                    <Hint title={c.note}>
                      <span tabIndex={0} className="underline decoration-dotted underline-offset-4 outline-none">
                        {CASH_LABEL[c.kind]}
                      </span>
                    </Hint>
                  ) : (
                    CASH_LABEL[c.kind]
                  )}
                  {c.source === 'manual' && <span className="ml-1 text-[11px]">(ručně)</span>}
                </td>
                <td className="py-1.5">{c.source === 'manual' && <DeleteCash id={c.id} date={c.date} />}</td>
                <td className="num py-1.5 text-muted-foreground">{fmoney(c.amount, c.currency)}</td>
                <td className={`num py-1.5 ${toneOf(c.amountCzk)}`}>
                  {signed(fczk(c.amountCzk), c.amountCzk)}
                </td>
                <td />
                <td />
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-separator text-xs">
              <td colSpan={9} className="pt-2.5 pb-1">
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
                    <span className={`font-semibold ${toneOf(income)}`}>{signed(fczk(income), income)}</span>
                  </span>
                  <span>
                    <span className="text-muted-foreground">Realizováno </span>
                    <span className={`font-semibold ${toneOf(realized)}`}>
                      {signed(fczk(realized), realized)}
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
