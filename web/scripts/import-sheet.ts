/**
 * One-time (re-runnable) import from the "My Finance" Google Sheet into local SQLite.
 *
 *   npm run import:sheet -- [--sheet <spreadsheetId>] [--yes]
 *       Replaces ALL data in the local DB (categories, plans, transactions, snapshots, settings).
 *
 *   npm run import:sheet -- --sheet <spreadsheetId> --merge [--year 2025]
 *       Adds/replaces ONE year from an older yearly sheet: that year's categories, plans and
 *       transactions. Other years, snapshots and settings are left alone. Category ids are per
 *       year, so a sheet that reuses ids with other meanings is fine.
 *
 * Uses ../service-account.json and GOOGLE_SHEET_ID_PROD from ../.env (same as the ETL).
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { config } from 'dotenv';
import { google } from 'googleapis';
import {
  type Category,
  DEFAULT_SETTINGS,
  type Plan,
  type Settings,
  type SnapshotInput,
  type SnapshotItem,
  type TransactionInput,
} from '../shared/types.ts';
import { DB_PATH, makeRepo, openDatabase } from '../server/db.ts';

const repo = makeRepo(openDatabase());

const ROOT = resolve(import.meta.dirname, '../..');
config({ path: resolve(ROOT, '.env'), quiet: true });

const { values: args } = parseArgs({
  options: {
    sheet: { type: 'string' },
    yes: { type: 'boolean', default: false },
    merge: { type: 'boolean', default: false },
    year: { type: 'string' },
  },
});

const spreadsheetId = args.sheet ?? process.env.GOOGLE_SHEET_ID_PROD;
if (!spreadsheetId) throw new Error('No sheet id: pass --sheet <id> or set GOOGLE_SHEET_ID_PROD in ../.env');

const keyFile = resolve(ROOT, 'service-account.json');
if (!existsSync(keyFile)) throw new Error(`Missing ${keyFile}`);

type Cell = string | number | boolean | undefined;
type Grid = Cell[][];

const sheets = google.sheets({
  version: 'v4',
  auth: new google.auth.GoogleAuth({ keyFile, scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'] }),
});

const read = async (range: string): Promise<Grid> => {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range,
    valueRenderOption: 'UNFORMATTED_VALUE',
    dateTimeRenderOption: 'SERIAL_NUMBER',
  });
  return (res.data.values ?? []) as Grid;
};

const num = (v: Cell): number => (typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.')) || 0);
const str = (v: Cell): string => (v === undefined || v === null ? '' : String(v).trim());

/** Google Sheets serial date -> YYYY-MM-DD */
const serialToIso = (serial: number): string =>
  new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);

const isSerialDate = (v: Cell): v is number => typeof v === 'number' && v > 30_000 && v < 80_000;

// ---------- categories + plans ----------
const parseExpenseCategories = (grid: Grid, year: number) => {
  const categories: Category[] = [];
  const plans: Plan[] = [];
  let parent: string | null = null;
  grid.forEach((row, i) => {
    const id = str(row[0]);
    const name = str(row[1]);
    if (!id || !name) return;
    const isParent = /^[A-Z]$/.test(id);
    if (isParent) parent = id;
    categories.push({ id, kind: 'expense', parentId: isParent ? null : parent, name, sort: i });
    if (!isParent) {
      plans.push({ year, categoryId: id, realistic: num(row[2]), negative: num(row[3]), positive: num(row[4]) });
    }
  });
  return { categories, plans };
};

const parseIncomeCategories = (grid: Grid, year: number) => {
  const categories: Category[] = [];
  const plans: Plan[] = [];
  grid.forEach((row, i) => {
    const id = str(row[0]);
    const name = str(row[1]);
    if (!id.startsWith('INC_') || !name) return;
    categories.push({ id, kind: 'income', parentId: null, name, sort: i });
    const p = num(row[2]);
    plans.push({ year, categoryId: id, realistic: p, negative: p, positive: p });
  });
  return { categories, plans };
};

// ---------- transactions ----------
const parseTransactions = (grid: Grid, kind: TransactionInput['kind']): TransactionInput[] =>
  grid
    // investments may be negative (sales); expenses/incomes must be positive
    .filter((row) => (kind === 'investment' ? num(row[1]) !== 0 : num(row[1]) > 0) && isSerialDate(row[2]))
    .map((row) => ({
      kind,
      categoryId: kind === 'investment' ? null : str(row[0]) || null,
      amount: num(row[1]),
      date: serialToIso(row[2] as number),
      bank: str(row[3]),
      description: str(row[4]),
      note: kind === 'investment' ? str(row[5]) : '',
    }));

// ---------- snapshots (progress tabs) ----------
const COMPUTED = [
  /^dluhy - pohledávky/i,
  /^bez pohl/i,
  /^vysoká likvidita/i,
  /^kvartálně/i,
  /^q\/q$/i,
  /^y\/y$/i,
  /^od začátku roku/i,
  /celkem/i,
  /^yoy$/i,
  /^z toho/i,
  /bilance/i,
  /^doma\b/i,
];

const guessType = (name: string): string => {
  const n = name.toLowerCase();
  if (/dluh|pohled|kauce|mzda|dividend/.test(n)) return 'závazkové vztahy';
  if (/hořice|pole|byt|zahrada/.test(n)) return 'nemovitost';
  if (/zlat/.test(n)) return 'zlato';
  if (/krypto|crypto|btc/.test(n)) return 'krypto';
  if (/ebr|trading|fond|mintos|akcie/.test(n)) return 'akcie';
  if (/eur|revolut|valut/.test(n)) return 'valuty';
  return 'cash';
};

const parseSnapshots = (grid: Grid): SnapshotInput[] => {
  const out: SnapshotInput[] = [];
  let cur: SnapshotInput | null = null;

  for (const row of grid) {
    if (isSerialDate(row[1])) {
      cur = { date: serialToIso(row[1]), label: '', items: [] };
      out.push(cur);
    } else if (cur && !cur.label && str(row[1]) && !str(row[2])) {
      cur.label = str(row[1]);
    } else if (cur && /^Q\d|^\d{4}-Q\d/.test(str(row[1])) && !cur.label) {
      cur.label = str(row[1]);
    }
    if (!cur) continue;

    // asset: name in C, then either [type, value] (new layout) or [value] (old layout)
    const name = str(row[2]);
    if (name && !COMPUTED.some((re) => re.test(name))) {
      const newLayout = typeof row[3] === 'string' && str(row[3]) !== '' && !str(row[3]).startsWith('#');
      const item: SnapshotItem = newLayout
        ? { section: 'asset', name, type: str(row[3]), value: num(row[4]) }
        : { section: 'asset', name, type: guessType(name), value: num(row[3]) };
      cur.items.push(item);
    }

    // movable property ("pasiva" in the sheet): name+value in H/I (new) or G/H (old)
    const [pName, pVal] =
      typeof row[7] === 'string' && typeof row[8] === 'number'
        ? [str(row[7]), row[8]]
        : typeof row[6] === 'string' && typeof row[7] === 'number'
          ? [str(row[6]), row[7]]
          : ['', 0];
    if (pName && !/celkem/i.test(pName)) {
      cur.items.push({ section: 'property', name: pName, type: 'movitý', value: pVal });
    }
  }
  return out.filter((s) => s.items.length > 0);
};

// ---------- settings ----------
const parseSettings = (g: Grid): Settings => {
  const cell = (r: number, c: number) => num(g[r - 1]?.[c]);
  // budgeting!A1:J33 -> column H = index 7, I = index 8
  return {
    ...DEFAULT_SETTINGS,
    growthGoalYear: cell(2, 7) || DEFAULT_SETTINGS.growthGoalYear,
    saveGoal: cell(4, 7) || DEFAULT_SETTINGS.saveGoal,
    retirementTarget: cell(11, 7) || DEFAULT_SETTINGS.retirementTarget,
    allocation: {
      cash: cell(19, 8),
      btc: cell(20, 8),
      gold: cell(21, 8),
      etf: cell(22, 8),
      stocks: cell(23, 8),
    },
    assetTargets: { gold: cell(31, 8), btc: cell(32, 8), cash: cell(33, 8) },
  };
};

// ---------- run ----------
const transactionsFrom = (expenses: Grid, incomes: Grid, investments: Grid) => [
  ...parseTransactions(expenses, 'expense'),
  ...parseTransactions(incomes, 'income'),
  ...parseTransactions(investments, 'investment'),
];

/** Unknown category ids in transactions -> placeholder categories so nothing is lost. */
const orphansOf = (txs: TransactionInput[], categories: Category[]) => {
  const known = new Set(categories.map((c) => c.id));
  return [...new Set(txs.map((t) => t.categoryId).filter((id): id is string => !!id && !known.has(id)))];
};

const writeCategories = (year: number, categories: Category[], orphans: string[]) => {
  for (const c of categories) repo.upsertCategory(year, c);
  orphans.forEach((id, i) =>
    repo.upsertCategory(year, {
      id,
      kind: id.startsWith('INC_') ? 'income' : 'expense',
      parentId: null,
      name: `? ${id}`,
      sort: 1000 + i,
    }),
  );
};

const summary = (year: number, cats: Category[], orphans: string[], txs: TransactionInput[]) =>
  `  year:          ${year}
  categories:    ${cats.filter((c) => c.kind === 'expense').length} expense, ${cats.filter((c) => c.kind === 'income').length} income${orphans.length ? ` (+${orphans.length} unknown: ${orphans.join(', ')})` : ''}
  transactions:  ${txs.filter((t) => t.kind === 'expense').length} expenses, ${txs.filter((t) => t.kind === 'income').length} incomes, ${txs.filter((t) => t.kind === 'investment').length} investments`;

const mergeYear = async () => {
  console.log('Reading sheet…');
  const [helper, expPlan, incPlan, expenses, incomes, investments] = await Promise.all([
    read('helper!H7'),
    read("'exp. p/r'!A3:E60"),
    read("'inc. p/r'!A3:C12"),
    read('expenses!A:E'),
    read('incomes!A:E'),
    read('investments!A:F'),
  ]);
  const year = Number(args.year) || num(helper[0]?.[0]);
  if (!year) throw new Error('Cannot tell the sheet\'s year: pass --year <yyyy>.');

  const exp = parseExpenseCategories(expPlan, year);
  const inc = parseIncomeCategories(incPlan, year);
  const cats = [...exp.categories, ...inc.categories];
  const all = transactionsFrom(expenses, incomes, investments);
  const txs = all.filter((t) => t.date.startsWith(`${year}-`));
  const skipped = all.length - txs.length;
  const orphans = orphansOf(txs, cats);

  const existing = repo.listTransactions(year).length;
  if (existing > 0 && !args.yes) {
    console.error(`Local DB already has ${existing} transactions in ${year}. Re-run with --yes to REPLACE that year.`);
    process.exit(1);
  }

  repo.tx(() => {
    repo.db.prepare('DELETE FROM transactions WHERE date >= ? AND date <= ?').run(`${year}-01-01`, `${year}-12-31`);
    repo.db.prepare('DELETE FROM plans WHERE year = ?').run(year);
    repo.db.prepare('DELETE FROM categories WHERE year = ?').run(year);
    writeCategories(year, cats, orphans);
    for (const p of [...exp.plans, ...inc.plans]) repo.upsertPlan(p);
    for (const t of txs) repo.insertTransaction(t);
  });

  console.log(`Merged into ${DB_PATH}
${summary(year, cats, orphans, txs)}${skipped ? `\n  skipped:       ${skipped} rows dated outside ${year}` : ''}`);
};

const replaceAll = async () => {
  const existing = repo.categoryYears().length;
  if (existing > 0 && !args.yes) {
    console.error('Local DB already has data. Re-run with --yes to WIPE it and re-import.');
    process.exit(1);
  }

  console.log('Reading sheet…');
  const [helper, expPlan, incPlan, expenses, incomes, investments, progress, progressOld, budgeting] =
    await Promise.all([
      read('helper!H7'),
      read("'exp. p/r'!A3:E60"),
      read("'inc. p/r'!A3:C12"),
      read('expenses!A:E'),
      read('incomes!A:E'),
      read('investments!A:F'),
      read('progress!A:L'),
      read("'progress 2018 - 2025'!A:L"),
      read('budgeting!A1:J33'),
    ]);

  const year = Number(args.year) || num(helper[0]?.[0]) || new Date().getFullYear();
  const exp = parseExpenseCategories(expPlan, year);
  const inc = parseIncomeCategories(incPlan, year);
  const cats = [...exp.categories, ...inc.categories];
  const txs = transactionsFrom(expenses, incomes, investments);

  const current = parseSnapshots(progress);
  const seen = new Set(current.map((s) => s.date));
  const snapshots = [...parseSnapshots(progressOld).filter((s) => !seen.has(s.date)), ...current];
  const settings = parseSettings(budgeting);
  const orphans = orphansOf(txs, cats);

  repo.tx(() => {
    repo.db.exec(
      'DELETE FROM snapshot_items; DELETE FROM snapshots; DELETE FROM transactions; DELETE FROM plans; DELETE FROM categories;',
    );
    writeCategories(year, cats, orphans);
    for (const p of [...exp.plans, ...inc.plans]) repo.upsertPlan(p);
    for (const t of txs) repo.insertTransaction(t);
    for (const s of snapshots) repo.insertSnapshot(s);
    repo.saveSettings(settings);
  });

  console.log(`Imported into ${DB_PATH}
${summary(year, cats, orphans, txs)}
  snapshots:     ${snapshots.length} (${snapshots.map((s) => s.date).toSorted()[0]} → ${snapshots.map((s) => s.date).toSorted().at(-1)})`);
};

const main = () => (args.merge ? mergeYear() : replaceAll());

await main();
