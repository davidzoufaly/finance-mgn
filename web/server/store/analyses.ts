import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Analysis, type AnalysisSummary, decodeAnalysis } from '../../shared/analysis.ts';

/**
 * The /stock-analysis skill's reports: `<dir>/<SYMBOL>/<YYYY-MM-DD>.json`, one file per run. Read-only here;
 * the skill writes them. A file that does not fit the schema is skipped in the list and refused when opened.
 */
export const ANALYSES_DIR =
  process.env.ANALYSES_DIR ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../data/analyses');

const SYMBOL = /^[A-Z0-9.^=-]{1,20}$/;
const FILE = /^(\d{4}-\d{2}-\d{2})\.json$/;

export function makeAnalysesStore(dir = ANALYSES_DIR) {
  /** a symbol's run dates, newest first */
  const dates = (symbol: string): string[] => {
    if (!SYMBOL.test(symbol)) return [];
    const d = join(dir, symbol);
    if (!existsSync(d)) return [];
    return readdirSync(d)
      .map((f) => FILE.exec(f)?.[1])
      .filter((x): x is string => x !== undefined)
      .toSorted()
      .toReversed();
  };

  const read = (symbol: string, date: string): Analysis => {
    const raw = JSON.parse(readFileSync(join(dir, symbol, `${date}.json`), 'utf8')) as unknown;
    return decodeAnalysis(raw);
  };

  return {
    dir,
    /** The latest valid analysis of every symbol, newest first. */
    list(): AnalysisSummary[] {
      if (!existsSync(dir)) return [];
      const out: AnalysisSummary[] = [];
      for (const symbol of readdirSync(dir)) {
        const all = dates(symbol);
        for (const date of all) {
          try {
            const a = read(symbol, date);
            out.push({
              symbol: a.symbol,
              company: a.company,
              date: a.date,
              verdict: a.verdict,
              summary: a.summary,
              buyPrice: a.buyPrice,
              entryCeiling: a.entryCeiling,
              currency: a.currency,
              dates: all,
            });
            break;
          } catch {
            // a broken file: try the run before it
          }
        }
      }
      return out.toSorted((a, b) => b.date.localeCompare(a.date) || a.symbol.localeCompare(b.symbol));
    },
    /** One run (the latest when `date` is left out), with every run's date. */
    get(symbol: string, date?: string): { analysis: Analysis; dates: string[] } {
      const s = symbol.toUpperCase();
      const all = dates(s);
      const pick = date ?? all[0];
      if (pick === undefined || !all.includes(pick)) throw new Error(`Analýza ${s} nenalezena.`);
      try {
        return { analysis: read(s, pick), dates: all };
      } catch (e) {
        throw new Error(`Analýza ${s} (${pick}) je poškozená: ${e instanceof Error ? e.message.split('\n')[0] : e}`, {
          cause: e,
        });
      }
    },
  };
}
export type AnalysesStore = ReturnType<typeof makeAnalysesStore>;
