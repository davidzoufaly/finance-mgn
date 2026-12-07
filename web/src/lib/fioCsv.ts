import type { Trade } from '../../shared/types.ts';

const HEADER = 'Datum;Čas;Typ;Směr;Symbol';

/** The Fio e-Broker trade export ("Obchody"), recognised by its header. */
export const isFioCsv = (text: string): boolean => text.replace(/^﻿/, '').startsWith(HEADER);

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
  const rows = text
    .replace(/^﻿/, '')
    .split('\n')
    .map((l) => l.replace(/\r$/, ''))
    .filter((l) => l.trim())
    .slice(1)
    .map((l) => l.split(';'));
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
