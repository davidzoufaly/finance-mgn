import { ChevronRight, ExternalLink } from 'lucide-react';
import { Fragment, type ReactNode, useState } from 'react';
import { fczk, fdate, fmoney, fpct, showsZero, signed } from '@/lib/format';
import {
  heldText,
  type LotMove,
  lotChange,
  type Position,
  type PositionIncome,
  type TradeRow,
} from '@/lib/portfolio';
import { Hint } from '@/components/ui/hint';
import { Panel } from '../widgets';
import { BUY, SELL } from './tradeColors';

/** green / red by the number as shown: one that rounds to zero ("0 Kč", "0,0 %") stays white */
const toneOf = (n: number | undefined, shown: string) =>
  n === undefined || !Number.isFinite(n) || showsZero(shown)
    ? ''
    : n > 0
      ? 'text-green'
      : n < 0
        ? 'text-red'
        : '';
/** "1 pozice", "3 pozice", "27 pozic" */
const pozic = (n: number) => `${n} ${n >= 1 && n <= 4 ? 'pozice' : 'pozic'}`;
const fnum = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 4 });

/** A Kč amount with the instrument-currency amount small underneath (skipped for Kč instruments). */
function Money({
  czk,
  ccy,
  currency,
  sign,
  tone,
}: {
  czk?: number;
  ccy?: number;
  currency: string;
  sign?: boolean;
  tone?: boolean;
}) {
  if (czk === undefined || !Number.isFinite(czk)) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={`block ${tone ? toneOf(czk, fczk(czk)) : ''}`}>
      {sign ? signed(fczk(czk), czk) : fczk(czk)}
      {currency !== 'CZK' && ccy !== undefined && Number.isFinite(ccy) && (
        <span className="block text-[11px] text-muted-foreground">
          {sign ? signed(fmoney(ccy, currency), ccy) : fmoney(ccy, currency)}
        </span>
      )}
    </span>
  );
}

function BrokerBadge({ broker }: { broker: Position['broker'] }) {
  return (
    <span className="rounded-full bg-raised px-1.5 py-px text-[10px] font-medium text-muted-foreground">
      {broker === 'fio' ? 'Fio' : 'T212'}
    </span>
  );
}

/** The stock's page on Yahoo Finance, in a new tab (the symbols are Yahoo's own). */
function YahooLink({ symbol }: { symbol: string }) {
  return (
    <Hint content={`${symbol} na Yahoo Finance`} side="top">
      <a
        href={`https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`}
        target="_blank"
        rel="noreferrer"
        aria-label={`${symbol} na Yahoo Finance`}
        // the row toggles its trades on a click: a click on the link only opens Yahoo
        onClick={(e) => e.stopPropagation()}
        className="rounded p-0.5 text-muted-foreground outline-none hover:text-blue focus-visible:ring-2 focus-visible:ring-blue"
      >
        <ExternalLink className="size-3" />
      </a>
    </Hint>
  );
}

/** The trades of one position, under its row. */
/** Kč, then the % and the amount in the stock's currency, on two lines like the position's own cells */
function TwoLine({ m, currency }: { m: LotMove; currency: string }) {
  return (
    <>
      <span className={`block ${toneOf(m.abs, fczk(m.abs))}`}>{signed(fczk(m.abs), m.abs)}</span>
      {currency !== 'CZK' && Number.isFinite(m.ccy) && (
        <span className="block text-[11px] whitespace-nowrap text-muted-foreground">
          {signed(fmoney(m.ccy, currency), m.ccy)}
        </span>
      )}
    </>
  );
}

/** A % in its own (sortable) column, green / red like the amounts. */
function Pct({ v }: { v?: number }) {
  if (v === undefined || !Number.isFinite(v)) return null;
  return <span className={toneOf(v, fpct(v))}>{signed(fpct(v), v)}</span>;
}

/**
 * An open position's trades as rows of the table itself, each number under its column: a purchase's price,
 * today's move, its change since it was bought, what it cost and what it is worth now; a sale's realized gain.
 */
function LotRows({ position: p, today }: { position: Position; today: string }) {
  return (
    <>
      {p.trades.toReversed().map((t) => {
        const lot = lotChange(t, p, today);
        const cost = t.amountCzk + t.feeCzk;
        return (
          <tr key={t.id} className="border-b border-separator/30 align-top text-xs text-muted-foreground">
            <td className="py-1 pr-3 pl-5 whitespace-nowrap tabular-nums">
              {fdate(t.date)} {/* the chart's trade colours, like the Obchody tab */}
              <span style={{ color: t.side === 'buy' ? BUY : SELL }}>
                {t.side === 'buy' ? 'nákup' : 'prodej'}
              </span>
            </td>
            <td className="num py-1">{fnum.format(t.quantity)}</td>
            <td className="num py-1" />
            <td className="num py-1">{fmoney(t.price, t.currency)}</td>
            <td className="num py-1">{lot && <TwoLine m={lot.day} currency={t.currency} />}</td>
            <td className="num py-1">{lot && <Pct v={lot.day.pct} />}</td>
            <td className="num py-1">
              {lot ? (
                <TwoLine m={lot.total} currency={t.currency} />
              ) : t.realizedCzk !== undefined && Number.isFinite(t.realizedCzk) ? (
                <>
                  <span className={`block ${toneOf(t.realizedCzk, fczk(t.realizedCzk))}`}>
                    {signed(fczk(t.realizedCzk), t.realizedCzk)}
                  </span>
                  <span className="block text-[11px]">realizováno</span>
                </>
              ) : null}
            </td>
            <td className="num py-1">{lot && <Pct v={lot.total.pct} />}</td>
            <td className="num py-1">
              {t.side === 'buy' && (
                <>
                  <span className="block text-foreground">{fczk(cost)}</span>
                  {t.fee > 0 && (
                    <span className="block text-[11px]">
                      poplatek {fmoney(t.fee, t.feeCurrency || t.currency)}
                      {t.feeEstimated && ' (odhad)'}
                    </span>
                  )}
                </>
              )}
            </td>
            <td className="num py-1">
              {lot ? (
                <span className="text-foreground">{fczk(lot.total.abs + cost)}</span>
              ) : (
                <>
                  <span className="block">{fczk(t.amountCzk - t.feeCzk)}</span>
                  <span className="block text-[11px]">prodáno za</span>
                </>
              )}
            </td>
          </tr>
        );
      })}
    </>
  );
}

/** A closed position's trades, under its row. */
function TradeRows({ trades, cols }: { trades: TradeRow[]; cols: number }) {
  return (
    <tr>
      <td colSpan={cols} className="pb-2 pl-5">
        <table className="w-full text-xs">
          <tbody>
            {trades.toReversed().map((t) => (
              <tr key={t.id} className="border-b border-separator/30 text-muted-foreground last:border-b-0">
                <td className="py-1 pr-3 tabular-nums">{fdate(t.date)}</td>
                <td className="py-1 pr-3" style={{ color: t.side === 'buy' ? BUY : SELL }}>
                  {t.side === 'buy' ? 'nákup' : 'prodej'}
                </td>
                <td className="num py-1 pr-3">{fnum.format(t.quantity)} ks</td>
                <td className="num py-1 pr-3">{fmoney(t.price, t.currency)}</td>
                <td className="num py-1 pr-3 text-foreground">{fczk(t.amountCzk)}</td>
                <td className="num py-1 pr-3">
                  {t.fee ? (
                    <>
                      poplatek {fmoney(t.fee, t.feeCurrency || t.currency)}
                      {t.feeEstimated && <span className="ml-1 opacity-70">(odhad)</span>}
                    </>
                  ) : (
                    ''
                  )}
                </td>
                <td className={`num py-1 ${toneOf(t.realizedCzk, fczk(t.realizedCzk))}`}>
                  {t.realizedCzk !== undefined && Number.isFinite(t.realizedCzk)
                    ? `${signed(fczk(t.realizedCzk), t.realizedCzk)} realizováno`
                    : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </td>
    </tr>
  );
}

function Toggle({
  open,
  label,
  onClick,
  children,
}: {
  open: boolean;
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`${label}: ${open ? 'skrýt' : 'ukázat'} obchody`}
      onClick={(e) => {
        // the row toggles too: don't let the click reach it
        e.stopPropagation();
        onClick();
      }}
      className="inline-flex items-center gap-1.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-blue"
    >
      <ChevronRight className={`size-3.5 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} />
      {children}
    </button>
  );
}

/** A column header; with a `sortKey` it sorts the table on click (a second click flips the order). */
function SortTh<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  align,
}: {
  label: string;
  sortKey?: K;
  sort: { key: K; desc: boolean };
  onSort: (key: K) => void;
  align: 'left' | 'right';
}) {
  const active = sortKey !== undefined && sortKey === sort.key;
  return (
    <th
      aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : undefined}
      className={`py-1.5 font-medium ${align === 'left' ? 'pr-3 text-left' : 'num'}`}
    >
      {sortKey ? (
        <button
          type="button"
          onClick={() => onSort(sortKey)}
          className={`inline-flex items-center gap-0.5 rounded-md outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-blue ${active ? 'text-foreground' : ''}`}
        >
          {label}
          <span aria-hidden className={active ? '' : 'opacity-0'}>
            {active && !sort.desc ? '↑' : '↓'}
          </span>
        </button>
      ) : (
        label
      )}
    </th>
  );
}

type ClosedKey = 'symbol' | 'bought' | 'sold' | 'held' | 'realized' | 'realizedPct';
const CLOSED_HEAD: { label: string; sort: ClosedKey; align: 'left' | 'right' }[] = [
  { label: 'Symbol', sort: 'symbol', align: 'left' },
  { label: 'Koupeno', sort: 'bought', align: 'left' },
  { label: 'Prodáno', sort: 'sold', align: 'left' },
  { label: 'Drženo', sort: 'held', align: 'left' },
  { label: 'Realizováno', sort: 'realized', align: 'right' },
  { label: 'Realizováno %', sort: 'realizedPct', align: 'right' },
];

/** A closed position with its first buy, last sale and days held, for the table and its sorting. */
const closedRow = (p: WithIncome) => {
  const bought = p.trades.find((t) => t.side === 'buy')?.date;
  const sold = p.trades.findLast((t) => t.side === 'sell')?.date;
  const days =
    bought && sold
      ? (Date.parse(`${sold}T00:00:00Z`) - Date.parse(`${bought}T00:00:00Z`)) / 86_400_000
      : undefined;
  return { p, bought, sold, days };
};
type ClosedRow = ReturnType<typeof closedRow>;

/** Sorts closed positions by a column; a row without that value goes last either way. */
const sortClosed = (rows: ClosedRow[], key: ClosedKey, desc: boolean) => {
  const value = (r: ClosedRow): string | number | undefined =>
    key === 'symbol'
      ? r.p.symbol
      : key === 'bought'
        ? r.bought
        : key === 'sold'
          ? r.sold
          : key === 'held'
            ? r.days
            : key === 'realized'
              ? r.p.realizedCzk
              : r.p.realizedPct;
  return rows.toSorted((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === undefined || y === undefined) return x !== undefined ? -1 : y !== undefined ? 1 : 0;
    const c = typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number);
    return desc ? -c : c;
  });
};

type SortKey = 'symbol' | 'quantity' | 'dayGain' | 'dayPct' | 'gain' | 'gainPct' | 'cost' | 'value';
/** the columns; prices are in each stock's own currency, so they don't sort (no `sort`) */
const HEAD: { label: string; sort?: SortKey }[] = [
  { label: 'Symbol', sort: 'symbol' },
  { label: 'ks', sort: 'quantity' },
  { label: 'Cena' },
  { label: 'Prům. cena' },
  { label: 'Dnes', sort: 'dayGain' },
  { label: 'Dnes %', sort: 'dayPct' },
  { label: 'Zisk', sort: 'gain' },
  { label: 'Zisk %', sort: 'gainPct' },
  { label: 'Nákupní cena', sort: 'cost' },
  { label: 'Hodnota', sort: 'value' },
];

/** Sorts positions by a column; positions without that number (no price) go last either way. */
const sortPositions = <P extends Position>(ps: P[], key: SortKey, desc: boolean) =>
  ps.toSorted((a, b) => {
    if (key === 'symbol') return (desc ? -1 : 1) * a.symbol.localeCompare(b.symbol);
    const x = a[key];
    const y = b[key];
    const okX = typeof x === 'number' && Number.isFinite(x);
    const okY = typeof y === 'number' && Number.isFinite(y);
    if (!okX || !okY) return okX ? -1 : okY ? 1 : 0;
    return desc ? y - x : x - y;
  });

/** Open positions as an accordion; closed ones in a collapsed section below. */
/** A position with what it paid out (dividends after tax) counted in its gain; the trade-only numbers kept. */
type WithIncome = Position & { paid?: PositionIncome; tradeGain?: number; tradeRealized: number };
const withIncome = (p: Position, paid: PositionIncome | undefined): WithIncome => {
  const net = paid?.net ?? 0;
  const gain = p.gain === undefined ? undefined : p.gain + net;
  const realized = p.realizedCzk + net;
  return {
    ...p,
    paid,
    tradeGain: p.gain,
    tradeRealized: p.realizedCzk,
    gain,
    gainPct: gain !== undefined && p.cost ? gain / p.cost : p.gainPct,
    realizedCzk: realized,
    realizedPct: p.soldCost > 0 ? realized / p.soldCost : undefined,
  };
};

/** one label · amount line of the gain hint; none for nothing */
const gainRow = (label: string, v: number | undefined) =>
  v === undefined || !Number.isFinite(v) || v === 0
    ? null
    : [
        <span key={`${label}-l`} className="text-muted-foreground">
          {label}
        </span>,
        <span key={`${label}-v`} className="text-right">
          {signed(fczk(v), v)}
        </span>,
      ];

/** The hint over a gain: the price move, the currency move and what the holding paid out, each in Kč. */
function GainParts({
  stock,
  fx,
  currency,
  paid,
}: {
  stock?: number;
  fx?: number;
  currency: string;
  paid?: PositionIncome;
}) {
  return (
    <span className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 tabular-nums">
      {gainRow('Akcie', stock)}
      {currency !== 'CZK' && gainRow('Měna', fx)}
      {gainRow('Dividendy', paid?.dividends)}
      {gainRow('Daň z dividend', paid?.tax)}
      {gainRow('Poplatky a jiné', paid?.other)}
      {currency === 'CZK' && !paid && (
        <span className="col-span-2 mt-0.5 text-muted-foreground">Obchoduje se v Kč: kurz nehraje roli.</span>
      )}
    </span>
  );
}

export function Positions({
  open: openRaw,
  closed: closedRaw,
  today,
  income,
}: {
  open: Position[];
  closed: Position[];
  today?: string;
  /** dividends, tax and fees per holding: counted in Zisk and Realizováno, itemised in their hints */
  income?: Map<string, PositionIncome>;
}) {
  const open = openRaw.map((p) => withIncome(p, income?.get(p.key)));
  const closed = closedRaw.map((p) => withIncome(p, income?.get(p.key)));
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [showClosed, setShowClosed] = useState(false);
  // by value, biggest first, until a header is clicked; a second click flips the order
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'value', desc: true });
  const rows = sortPositions(open, sort.key, sort.desc);
  const sortBy = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'symbol' }));
  const closedRealized = closed.reduce((a, p) => a + p.realizedCzk, 0);
  // closed ones: by the first buy, oldest first, until a header is clicked
  const [closedSort, setClosedSort] = useState<{ key: ClosedKey; desc: boolean }>({
    key: 'bought',
    desc: false,
  });
  const closedRows = sortClosed(closed.map(closedRow), closedSort.key, closedSort.desc);
  const sortClosedBy = (key: ClosedKey) =>
    setClosedSort((s) =>
      s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'symbol' && key !== 'bought' },
    );
  const toggle = (key: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  return (
    <div className="space-y-2.5">
      <Panel title="Pozice" aside={pozic(open.length)}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                {HEAD.map((h, i) => (
                  <SortTh
                    key={h.label}
                    label={h.label}
                    sortKey={h.sort}
                    sort={sort}
                    onSort={sortBy}
                    align={i === 0 ? 'left' : 'right'}
                  />
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const isOpen = expanded.has(p.key);
                return (
                  <Fragment key={p.key}>
                    <tr
                      className="h-12 cursor-pointer border-b border-separator/60 align-top transition-colors hover:bg-raised/40"
                      onClick={() => toggle(p.key)}
                    >
                      <td className="py-1.5 pr-3">
                        <span className="inline-flex items-center gap-1.5">
                          <Toggle open={isOpen} label={p.symbol} onClick={() => toggle(p.key)}>
                            <span className="font-medium">{p.symbol}</span>
                          </Toggle>
                          <YahooLink symbol={p.symbol} />
                          <BrokerBadge broker={p.broker} />
                        </span>
                      </td>
                      <td className="num py-1.5">{fnum.format(p.quantity)}</td>
                      <td className="num py-1.5">
                        {p.price === undefined ? (
                          <span className="text-xs text-muted-foreground">bez ceny</span>
                        ) : (
                          fmoney(p.price, p.currency)
                        )}
                      </td>
                      <td className="num py-1.5">{fmoney(p.avgPrice, p.currency)}</td>
                      <td className="num py-1.5">
                        {/* Kč, then the move in the stock's own currency; the % has its own column */}
                        <Money czk={p.dayGain} currency="CZK" sign tone />
                        {p.currency !== 'CZK' && p.price !== undefined && p.previousClose !== undefined && (
                          <span className="block text-[11px] whitespace-nowrap text-muted-foreground">
                            {signed(
                              fmoney(p.quantity * (p.price - p.previousClose), p.currency),
                              p.price - p.previousClose,
                            )}
                          </span>
                        )}
                      </td>
                      <td className="num py-1.5">
                        <Pct v={p.dayPct} />
                      </td>
                      <td className="num py-1.5">
                        {/* two lines like the other cells: Kč, then the gain in the stock's currency (the % has its own column);
                            the split into price and currency move is in the hint */}
                        <Hint
                          title={p.paid ? 'Zisk = akcie + měna + dividendy' : 'Zisk = akcie + měna'}
                          content={
                            <GainParts
                              stock={p.currency === 'CZK' ? p.tradeGain : p.stockGain}
                              fx={p.fxGain}
                              currency={p.currency}
                              paid={p.paid}
                            />
                          }
                        >
                          <span tabIndex={0} className="block outline-none">
                            <Money czk={p.gain} currency="CZK" sign tone />
                            {p.currency !== 'CZK' &&
                              p.gainCcy !== undefined &&
                              Number.isFinite(p.gainCcy) && (
                                <span className="block text-[11px] whitespace-nowrap text-muted-foreground">
                                  {signed(fmoney(p.gainCcy, p.currency), p.gainCcy)}
                                </span>
                              )}
                          </span>
                        </Hint>
                      </td>
                      <td className="num py-1.5">
                        <Pct v={p.gainPct} />
                      </td>
                      <td className="num py-1.5">
                        <Money czk={p.cost} ccy={p.costCcy} currency={p.currency} />
                      </td>
                      <td className="num py-1.5 font-medium">
                        <Money czk={p.value} ccy={p.valueCcy} currency={p.currency} />
                      </td>
                    </tr>
                    {isOpen && <LotRows position={p} today={today ?? ''} />}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      {closed.length > 0 && (
        <Panel
          title={
            <Toggle open={showClosed} label="Uzavřené pozice" onClick={() => setShowClosed((v) => !v)}>
              Uzavřené pozice
            </Toggle>
          }
          // the count on the right, like the open positions' "27 pozic"
          aside={
            <>
              {pozic(closed.length)} ·{' '}
              <span className={toneOf(closedRealized, fczk(closedRealized))}>
                realizováno {signed(fczk(closedRealized), closedRealized)}
              </span>
            </>
          }
        >
          {showClosed && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    {CLOSED_HEAD.map((h) => (
                      <SortTh
                        key={h.label}
                        label={h.label}
                        sortKey={h.sort}
                        sort={closedSort}
                        onSort={sortClosedBy}
                        align={h.align}
                      />
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {closedRows.map(({ p, bought, sold }) => {
                    const isOpen = expanded.has(p.key);
                    return (
                      <Fragment key={p.key}>
                        <tr
                          className="cursor-pointer border-b border-separator/60 hover:bg-raised/40"
                          onClick={() => toggle(p.key)}
                        >
                          <td className="py-1.5 pr-3">
                            <span className="inline-flex items-center gap-1.5">
                              <Toggle open={isOpen} label={p.symbol} onClick={() => toggle(p.key)}>
                                <span className="font-medium">{p.symbol}</span>
                              </Toggle>
                              <YahooLink symbol={p.symbol} />
                              <BrokerBadge broker={p.broker} />
                            </span>
                          </td>
                          <td className="py-1.5 pr-3 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                            {bought ? fdate(bought) : ''}
                          </td>
                          <td className="py-1.5 pr-3 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                            {sold ? fdate(sold) : ''}
                          </td>
                          <td className="py-1.5 pr-3 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                            {bought && sold ? heldText(bought, sold) : ''}
                          </td>
                          <td
                            className={`num py-1.5 font-medium ${toneOf(p.realizedCzk, fczk(p.realizedCzk))}`}
                          >
                            {/* like Zisk of the open positions: hover splits the gain into the stock and the currency */}
                            <Hint
                              title={
                                p.paid
                                  ? 'Realizováno = akcie + měna + dividendy'
                                  : 'Realizováno = akcie + měna'
                              }
                              content={
                                <GainParts
                                  stock={p.tradeRealized - (p.currency === 'CZK' ? 0 : p.realizedFxCzk)}
                                  fx={p.realizedFxCzk}
                                  currency={p.currency}
                                  paid={p.paid}
                                />
                              }
                            >
                              <span tabIndex={0} className="outline-none">
                                {signed(fczk(p.realizedCzk), p.realizedCzk)}
                              </span>
                            </Hint>
                          </td>
                          {/* the gain on what the sold shares cost */}
                          <td className="num py-1.5 font-medium">
                            <Pct v={p.realizedPct} />
                          </td>
                        </tr>
                        {isOpen && <TradeRows trades={p.trades} cols={6} />}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
