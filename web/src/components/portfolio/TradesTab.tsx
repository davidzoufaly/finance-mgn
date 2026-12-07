import { useMemo, useState } from 'react';
import type { Broker, PortfolioData } from '../../../shared/types.ts';
import { NativeSelect } from '@/components/ui/native-select';
import { fczk, fdate, fmoney, signed } from '@/lib/format';
import { buildPositions, cashInCzk } from '@/lib/portfolio';
import { Empty, Panel } from '../widgets';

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
    return [...pos.open, ...pos.closed]
      .flatMap((p) => p.trades)
      .filter((t) => t.date.startsWith(`${year}-`))
      .toSorted((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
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
            {cashRows.length > 0 && (
              <tr>
                <th colSpan={9} className="pt-3 pb-1 text-left text-xs font-medium text-muted-foreground">
                  Dividendy, daně a poplatky
                </th>
              </tr>
            )}
            {cashRows.map((c) => (
              <tr key={`c${c.id}`} className="border-b border-separator/60">
                <td className="py-1.5 pr-3 tabular-nums">{fdate(c.date)}</td>
                <td className="py-1.5 pr-3 font-medium">{c.symbol || '—'}</td>
                <td className="py-1.5 pr-3 text-muted-foreground">{c.broker === 'fio' ? 'Fio' : 'T212'}</td>
                <td className="py-1.5 pr-3 text-muted-foreground">{CASH_LABEL[c.kind]}</td>
                <td />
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
