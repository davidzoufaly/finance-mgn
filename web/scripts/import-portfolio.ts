/**
 * Imports a Fio e-Broker export (from the fio-ebroker-export skill) or a Yahoo portfolio CSV into the
 * running app, like the "Importovat obchody" button.
 *
 *   npm run import:fio                      # the newest ~/Downloads/Fio_obchody_*.csv
 *   npm run import:fio -- path/to/file.csv  # a given file
 *
 * Needs `npm run dev` (or `npm start`) running; PORT picks a non-default API port.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ImportSummary } from '../shared/types.ts';
import { importMessage } from '../src/lib/yahooCsv.ts';

const newestFioExport = (): string | undefined => {
  const dir = join(homedir(), 'Downloads');
  return readdirSync(dir)
    .filter((f) => /^Fio_obchody_.*\.csv$/i.test(f))
    .map((f) => join(dir, f))
    .toSorted((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
};

const file = process.argv[2] ?? newestFioExport();
if (!file) {
  console.error('Žádný soubor Fio_obchody_*.csv ve složce Stažené. Spusť skill /fio-ebroker-export, nebo zadej cestu k souboru.');
  process.exit(1);
}
const api = `http://127.0.0.1:${process.env.PORT ?? 8787}/api/portfolio/import`;
console.log(`Importuji ${file} …`);
let res: Response;
try {
  res = await fetch(api, { method: 'POST', headers: { 'content-type': 'text/csv' }, body: readFileSync(file, 'utf8') });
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
