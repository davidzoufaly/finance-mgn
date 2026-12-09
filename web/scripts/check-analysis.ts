/**
 * Checks a /stock-analysis report before the app shows it: `npm run check:analysis -- <file.json>`.
 * Refuses a file that breaks the schema (unknown keys included) or the skill's rules (shared/analysisChecks.ts),
 * and prints the calculator's scenario rows to compare with valuation.py.
 */
import { readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { decodeAnalysisStrict } from '../shared/analysis.ts';
import { analysisProblems } from '../shared/analysisChecks.ts';
import { dividendOf, scenario } from '../src/lib/analysis.ts';

const file = process.argv[2];
if (!file) {
  console.error('Použití: npm run check:analysis -- <soubor.json>');
  process.exit(2);
}
try {
  const a = decodeAnalysisStrict(JSON.parse(readFileSync(file, 'utf8')));
  const problems = analysisProblems(a);
  if (basename(file) !== `${a.date}.json`) problems.push(`soubor se má jmenovat ${a.date}.json`);
  if (basename(dirname(file)) !== a.symbol) problems.push(`soubor má ležet ve složce ${a.symbol}/`);
  for (const s of a.sections)
    for (const b of s.blocks)
      if (b.type === 'calculator')
        for (const p of b.presets) {
          const r = scenario({ price: b.price, eps: b.eps, years: b.years, hold: b.hold, dividend: dividendOf(b) }, p.growth, p.pe);
          console.log(
            `${p.name.padEnd(14)} EPS ${r.epsEnd.toFixed(2)}  cena ${r.target.toFixed(2)}  ` +
              `celkem ${(r.total * 100).toFixed(1)} %  ročně ${(r.yearly * 100).toFixed(1)} %  +div ${(r.withDiv * 100).toFixed(1)} %`,
          );
        }
  if (problems.length) {
    console.error(`Chyby (${problems.length}):\n${problems.map((p) => `- ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`OK: ${a.symbol} ${a.date} — ${a.verdict}`);
  console.log('Porovnej řádky nahoře s valuation.py scenarios (cena a výnos ročně se musí shodovat).');
} catch (e) {
  console.error(`Chyba: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
