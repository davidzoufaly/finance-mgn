/**
 * Imports Fio e-Broker exports (from the fio-ebroker-export skill) into the running app, like the
 * "Importovat obchody" button: the trades ("Obchody") and the cash balances ("Peníze").
 *
 *   npm run import:fio                      # the newest ~/Downloads/Fio_obchody_*.csv and Fio_penize_*.csv
 *   npm run import:fio -- path/to/file.csv  # a given file (either kind)
 *   npm run import:fio -- --force           # even when the trades look shorter than what is stored
 *
 * Needs `npm run dev` (or `npm start`) running; PORT picks a non-default API port.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ImportSummary } from '../shared/types.ts';
import { importMessage } from '../src/lib/portfolioImport.ts';

/** the newest file in Downloads whose name matches */
const newest = (pattern: RegExp): string | undefined => {
  const dir = join(homedir(), 'Downloads');
  return readdirSync(dir)
    .filter((f) => pattern.test(f))
    .map((f) => join(dir, f))
    .toSorted((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
};

const args = process.argv.slice(2);
const force = args.includes('--force');
const given = args.find((a) => a !== '--force');
const files = given
  ? [given]
  : [newest(/^Fio_obchody_.*\.csv$/i), newest(/^Fio_penize_.*\.csv$/i)].filter((f): f is string => !!f);
if (!files.length) {
  console.error(
    'Žádný soubor Fio_obchody_*.csv ani Fio_penize_*.csv ve složce Stažené. Spusť skill /fio-ebroker-export, nebo zadej cestu k souboru.',
  );
  process.exit(1);
}
const api = `http://127.0.0.1:${process.env.PORT ?? 8787}/api/portfolio/import${force ? '?force=1' : ''}`;
for (const file of files) {
  console.log(`Importuji ${file} …`);
  let res: Response;
  try {
    res = await fetch(api, {
      method: 'POST',
      headers: { 'content-type': 'text/csv' },
      body: readFileSync(file, 'utf8'),
    });
  } catch {
    console.error(`API na ${api} neodpovídá. Spusť ve složce web \`npm run dev\`.`);
    process.exit(1);
  }
  const body = (await res.json()) as ImportSummary & { error?: string };
  if (!res.ok) {
    console.error(body.error ?? `HTTP ${res.status}`);
    process.exit(1);
  }
  console.log(importMessage(body));
}
