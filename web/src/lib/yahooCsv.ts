import type { ImportSummary, Trade } from '../../shared/types.ts';

/** One trade row of a Yahoo Finance portfolio export, prices as written there. */
export interface CsvTrade {
  symbol: string;
  /** YYYY-MM-DD */
  date: string;
  side: 'buy' | 'sell';
  quantity: number;
  price: number;
  /** null when blank or 0 (Yahoo's default; Fio never trades for free) */
  commission: number | null;
}

const REQUIRED = ['Symbol', 'Trade Date', 'Purchase Price', 'Quantity', 'Transaction Type'] as const;

const columns = (text: string) => {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim());
  const header = (lines[0] ?? '').split(',').map((h) => h.trim());
  const rows = lines.slice(1).map((l) => {
    const cells = l.split(',');
    return (name: string) => (cells[header.indexOf(name)] ?? '').trim();
  });
  return { header, rows };
};

/** Reads the export by column names. Rows without a trade date are watchlist entries. */
export function parseYahooCsv(text: string): { trades: CsvTrade[]; watchlist: string[] } {
  const trades: CsvTrade[] = [];
  const watchlist: string[] = [];
  for (const get of columns(text).rows) {
    const symbol = get('Symbol');
    const day = get('Trade Date');
    if (!symbol) continue;
    if (!/^\d{8}$/.test(day)) {
      watchlist.push(symbol);
      continue;
    }
    const commission = Number(get('Commission'));
    trades.push({
      symbol,
      date: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`,
      side: get('Transaction Type').toUpperCase() === 'SELL' ? 'sell' : 'buy',
      quantity: Number(get('Quantity')),
      price: Number(get('Purchase Price')),
      commission: Number.isFinite(commission) && commission > 0 ? commission : null,
    });
  }
  return { trades, watchlist };
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Fio e-Broker fee by market, from its price list effective 1. 7. 2026. */
export function estimateFioFee(symbol: string, quantity: number, price: number): { fee: number; currency: string } {
  const volume = quantity * price;
  if (symbol.endsWith('.PR')) return { fee: round2(Math.min(1190, Math.max(40, volume * 0.0035))), currency: 'CZK' };
  if (symbol.endsWith('.DE')) {
    const fee = volume <= 1400 ? 3.95 : volume <= 3000 ? 4.95 : Math.max(6.95, volume * 0.0015);
    return { fee: round2(fee), currency: 'EUR' };
  }
  if (!symbol.includes('.')) return { fee: quantity > 100 ? 9.95 : 7.95, currency: 'USD' };
  return { fee: 0, currency: '' };
}

/** The currency an exchange suffix implies, for when Yahoo can't be asked. */
export function currencyFromSuffix(symbol: string): { currency: string; priceDivisor: number } {
  if (symbol.endsWith('.PR')) return { currency: 'CZK', priceDivisor: 1 };
  if (symbol.endsWith('.DE')) return { currency: 'EUR', priceDivisor: 1 };
  if (symbol.endsWith('.L')) return { currency: 'GBP', priceDivisor: 100 };
  if (!symbol.includes('.')) return { currency: 'USD', priceDivisor: 1 };
  return { currency: '', priceDivisor: 1 };
}

/**
 * The whole import, without I/O: checks the file, drops skipped symbols, sets currency (Yahoo's, else
 * from the suffix), converts pence and fills in fees (the CSV's when > 0, else Fio's price list).
 */
export function csvToTrades(
  text: string,
  known: Record<string, { currency: string; priceDivisor: number }>,
  skip: string[],
): { trades: Omit<Trade, 'id'>[]; summary: Omit<ImportSummary, 'unknown' | 'failed'> } {
  const { header } = columns(text);
  if (REQUIRED.some((c) => !header.includes(c))) throw new Error('Soubor není export portfolia z Yahoo.');
  const parsed = parseYahooCsv(text);
  if (parsed.trades.length === 0) throw new Error('V souboru nejsou žádné obchody.');
  const skipped = new Set<string>();
  const trades: Omit<Trade, 'id'>[] = [];
  for (const t of parsed.trades) {
    if (skip.includes(t.symbol)) {
      skipped.add(t.symbol);
      continue;
    }
    const { currency, priceDivisor } = known[t.symbol] ?? currencyFromSuffix(t.symbol);
    const price = t.price / priceDivisor;
    const est = t.commission === null ? estimateFioFee(t.symbol, t.quantity, price) : null;
    trades.push({
      source: 'yahoo-csv',
      broker: 'fio',
      symbol: t.symbol,
      date: t.date,
      side: t.side,
      quantity: t.quantity,
      price,
      currency,
      fee: est ? est.fee : (t.commission ?? 0),
      feeCurrency: est ? est.currency || currency : currency,
      feeEstimated: est !== null,
    });
  }
  // only skipped symbols left: storing nothing would wipe every Fio trade
  if (trades.length === 0) throw new Error('V souboru nejsou žádné obchody.');
  return { trades, summary: { imported: trades.length, watchlist: parsed.watchlist.length, skipped: [...skipped] } };
}

/** The toast after an import: what came in, what was skipped, and which prices Yahoo didn't give. */
export function importMessage(s: ImportSummary): string {
  const cash = s.cash ? `${s.cash} dividend, daní a poplatků` : '';
  return [
    s.imported === 0 && cash ? `Importováno ${cash} (obchody beze změny)` : `Importováno ${s.imported} obchodů`,
    s.imported === 0 ? '' : cash,
    s.skipped.length ? `přeskočeno ${s.skipped.join(', ')}` : '',
    s.unknown.length ? `neznámé: ${s.unknown.join(', ')}` : '',
    s.failed.length ? `ceny nedostupné: ${s.failed.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
