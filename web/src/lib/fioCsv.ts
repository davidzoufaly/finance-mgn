import type { CashEvent, FioBalances, Trade } from '../../shared/types.ts';

const HEADER = 'Datum;Čas;Typ;Směr;Symbol';

/** The Fio e-Broker trade export ("Obchody"), recognised by its header. */
export const isFioCsv = (text: string): boolean => text.replace(/^﻿/, '').startsWith(HEADER);

const CASH_HEADER = 'Datum;Čas;Měna;Celkem;Na cestě';

/** The Fio e-Broker cash export ("Peníze"): one row per currency, the balances at the moment of export. */
export const isFioCashCsv = (text: string): boolean => text.replace(/^﻿/, '').startsWith(CASH_HEADER);

/** Prague codes whose Yahoo symbol isn't just the code after "BAA". */
const PRAGUE: Record<string, string> = { CZGCE: 'COLT', GECBA: 'MONET' };
/** renamed or oddly written US tickers */
const RENAMED: Record<string, string> = { 'FB*': 'META', 'BRK B': 'BRK-B' };

/** A Fio symbol as Yahoo knows it: BAACSG → CSG.PR, FB* → META, BMW (EUR) → BMW.DE. */
export function fioSymbolToYahoo(symbol: string, currency: string): string {
  if (RENAMED[symbol]) return RENAMED[symbol];
  if (symbol.startsWith('BAA') && currency === 'CZK') {
    const code = symbol.slice(3);
    return `${PRAGUE[code] ?? code}.PR`;
  }
  const clean = symbol.replace(/\*$/, '').replace(/ /g, '-');
  return currency === 'EUR' && !clean.includes('.') ? `${clean}.DE` : clean;
}

const currencyOfSymbol = (s: string) => (s.endsWith('.PR') ? 'CZK' : s.endsWith('.DE') ? 'EUR' : 'USD');

/** One line of the export: `;`-separated, a field in double quotes may hold `;` and `""` (a quote). */
export function splitFioLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur === '') quoted = true;
    else if (ch === ';') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

const rowsOf = (text: string) =>
  text
    .replace(/^\uFEFF/, '')
    .split('\n')
    .map((l) => l.replace(/\r$/, ''))
    .filter((l) => l.trim())
    .slice(1)
    .map(splitFioLine);

/** Fio row types that are money, not trades, and what they are. Transfers (Převod) are left out. */
const CASH_KINDS: Record<string, CashEvent['kind']> = {
  Dividenda: 'dividend',
  'Daň z dividendy': 'tax',
  'Oprava daně z dividendy': 'tax',
  'ADR poplatek': 'fee',
  'Vrácení poplatku FINRA': 'fee',
  'Kompenzace spin-off': 'other',
};

/** Dividends, their tax and corrections, ADR fees, refunds and spin-off cash from the Fio export, signed. */
export function parseFioCash(text: string): Omit<CashEvent, 'id'>[] {
  const out: Omit<CashEvent, 'id'>[] = [];
  for (const r of rowsOf(text)) {
    const kind = CASH_KINDS[r[2] ?? ''];
    if (!kind) continue;
    const currency = r[7] ?? '';
    const col = currency === 'CZK' ? 8 : currency === 'USD' ? 10 : currency === 'EUR' ? 12 : -1;
    const amount = col >= 0 ? num(r[col]) : Number.NaN;
    if (!Number.isFinite(amount) || amount === 0) continue;
    out.push({
      source: 'fio-csv',
      broker: 'fio',
      symbol: r[4] ? fioSymbolToYahoo(r[4], currency) : '',
      date: isoDate(r[0] ?? ''),
      kind,
      amount,
      currency,
    });
  }
  return out;
}

const num = (s: string | undefined) => {
  const n = Number((s ?? '').replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : Number.NaN;
};
const isoDate = (d: string) => `${d.slice(6, 10)}-${d.slice(3, 5)}-${d.slice(0, 2)}`;

/**
 * Trades from the Fio e-Broker export. Prices and quantities are as traded (not split-adjusted), fees are
 * Fio's own. A foreign-currency trade takes the Kč rate of the currency exchange Fio booked at the same
 * moment (buying USD: its price is Kč per USD; selling USD for Kč: its price is USD per Kč).
 */
export function parseFioCsv(text: string): Omit<Trade, 'id'>[] {
  const rows = rowsOf(text);
  // exchanges by moment: Kč per unit of the foreign currency
  const fx = new Map<string, number>();
  for (const r of rows) {
    if (r[2] !== 'Směna měn') continue;
    const price = num(r[5]);
    if (!(price > 0)) continue;
    if (r[7] === 'CZK' && r[4] && r[4] !== 'CZK') fx.set(`${r[0]} ${r[1]} ${r[4]}`, price);
    else if (r[4] === 'CZK' && r[7] && r[7] !== 'CZK') fx.set(`${r[0]} ${r[1]} ${r[7]}`, 1 / price);
  }
  const out: Omit<Trade, 'id'>[] = [];
  for (const r of rows) {
    if (r[2] === 'Spin-off (připsání akcií)') {
      // shares credited in a spin-off: bought for nothing
      const symbol = fioSymbolToYahoo(r[4] ?? '', r[7] ?? '');
      const currency = r[7] || currencyOfSymbol(symbol);
      out.push({
        source: 'fio-csv',
        broker: 'fio',
        symbol,
        date: isoDate(r[0] ?? ''),
        time: r[1] ?? '',
        side: 'buy',
        quantity: num(r[6]),
        price: 0,
        currency,
        fee: 0,
        feeCurrency: currency,
        feeEstimated: false,
      });
      continue;
    }
    if (r[2] !== 'Nákup' && r[2] !== 'Prodej') continue;
    const currency = r[7] ?? '';
    const feeCol = currency === 'CZK' ? 9 : currency === 'USD' ? 11 : currency === 'EUR' ? 13 : -1;
    const fee = feeCol >= 0 ? Math.abs(num(r[feeCol])) : 0;
    const rate = currency === 'CZK' ? undefined : fx.get(`${r[0]} ${r[1]} ${currency}`);
    out.push({
      source: 'fio-csv',
      broker: 'fio',
      symbol: fioSymbolToYahoo(r[4] ?? '', currency),
      date: isoDate(r[0] ?? ''),
      time: r[1] ?? '',
      side: r[2] === 'Prodej' ? 'sell' : 'buy',
      quantity: num(r[6]),
      price: num(r[5]),
      currency,
      fee: Number.isFinite(fee) ? fee : 0,
      feeCurrency: currency,
      feeEstimated: false,
      ...(rate ? { fxCzk: rate } : {}),
    });
  }
  return out;
}

/**
 * The cash export's balance per currency ("Celkem"), as of the export's date and time; currencies with
 * an empty total are left out. Null for a file without rows.
 */
export function parseFioBalances(text: string): FioBalances | null {
  const lines = text
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .slice(1)
    .filter((l) => l.trim());
  if (!lines.length) return null;
  let asOf = '';
  const balances: FioBalances['balances'] = [];
  for (const line of lines) {
    const [date = '', time = '', currency = '', total = ''] = splitFioLine(line);
    if (!asOf && date) asOf = `${isoDate(date)}T${time}`;
    const amount = num(total);
    if (currency && total.trim() && Number.isFinite(amount)) balances.push({ currency, amount });
  }
  return { asOf, balances };
}
