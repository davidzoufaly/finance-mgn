import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  type Category,
  DEFAULT_SETTINGS,
  type Plan,
  type Settings,
  type Snapshot,
  type SnapshotInput,
  type SnapshotItem,
  type Transaction,
  type TransactionInput,
} from '../shared/types.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const DB_PATH = process.env.FINANCE_DB ?? resolve(here, '../data/finance.db');

mkdirSync(dirname(DB_PATH), { recursive: true });
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('expense', 'income')),
    parent_id TEXT REFERENCES categories(id),
    name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS plans (
    year INTEGER NOT NULL,
    category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    realistic REAL NOT NULL DEFAULT 0,
    negative REAL NOT NULL DEFAULT 0,
    positive REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (year, category_id)
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('expense', 'income', 'investment')),
    category_id TEXT REFERENCES categories(id),
    amount REAL NOT NULL,
    date TEXT NOT NULL,
    bank TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS tx_date ON transactions(date);

  CREATE TABLE IF NOT EXISTS snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS snapshot_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
    section TEXT NOT NULL CHECK (section IN ('asset', 'property')),
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT '',
    value REAL NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

type Row = Record<string, unknown>;

const toCategory = (r: Row): Category => ({
  id: String(r.id),
  kind: r.kind as Category['kind'],
  parentId: (r.parent_id as string | null) ?? null,
  name: String(r.name),
  sort: Number(r.sort),
});

const toPlan = (r: Row): Plan => ({
  year: Number(r.year),
  categoryId: String(r.category_id),
  realistic: Number(r.realistic),
  negative: Number(r.negative),
  positive: Number(r.positive),
});

const toTransaction = (r: Row): Transaction => ({
  id: Number(r.id),
  kind: r.kind as Transaction['kind'],
  categoryId: (r.category_id as string | null) ?? null,
  amount: Number(r.amount),
  date: String(r.date),
  bank: String(r.bank),
  description: String(r.description),
  note: String(r.note),
});

export const tx = <T>(fn: () => T): T => {
  if (db.isTransaction) return fn();
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
};

// ---------- categories ----------
export const listCategories = (): Category[] =>
  db.prepare('SELECT * FROM categories ORDER BY kind, sort, id').all().map(toCategory);

export const upsertCategory = (c: Category) =>
  db
    .prepare(
      `INSERT INTO categories (id, kind, parent_id, name, sort) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, parent_id = excluded.parent_id,
       name = excluded.name, sort = excluded.sort`,
    )
    .run(c.id, c.kind, c.parentId, c.name, c.sort);

export const deleteCategory = (id: string) => {
  const used = db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE category_id = ?').get(id) as Row;
  const children = db.prepare('SELECT COUNT(*) AS n FROM categories WHERE parent_id = ?').get(id) as Row;
  if (Number(used.n) > 0 || Number(children.n) > 0) {
    throw new Error('Kategorie se používá (transakce nebo podkategorie).');
  }
  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
};

// ---------- plans ----------
export const listPlans = (year: number): Plan[] =>
  db.prepare('SELECT * FROM plans WHERE year = ?').all(year).map(toPlan);

export const upsertPlan = (p: Plan) =>
  db
    .prepare(
      `INSERT INTO plans (year, category_id, realistic, negative, positive) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(year, category_id) DO UPDATE SET realistic = excluded.realistic,
       negative = excluded.negative, positive = excluded.positive`,
    )
    .run(p.year, p.categoryId, p.realistic, p.negative, p.positive);

export const copyPlans = (from: number, to: number) =>
  db
    .prepare(
      `INSERT OR IGNORE INTO plans (year, category_id, realistic, negative, positive)
       SELECT ?, category_id, realistic, negative, positive FROM plans WHERE year = ?`,
    )
    .run(to, from);

// ---------- transactions ----------
export const listTransactions = (year: number): Transaction[] =>
  db
    .prepare("SELECT * FROM transactions WHERE date >= ? AND date <= ? ORDER BY date DESC, id DESC")
    .all(`${year}-01-01`, `${year}-12-31`)
    .map(toTransaction);

export const insertTransaction = (t: TransactionInput): number =>
  Number(
    db
      .prepare(
        'INSERT INTO transactions (kind, category_id, amount, date, bank, description, note) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(t.kind, t.categoryId, t.amount, t.date, t.bank, t.description, t.note).lastInsertRowid,
  );

export const updateTransaction = (id: number, t: TransactionInput) =>
  db
    .prepare(
      'UPDATE transactions SET kind = ?, category_id = ?, amount = ?, date = ?, bank = ?, description = ?, note = ? WHERE id = ?',
    )
    .run(t.kind, t.categoryId, t.amount, t.date, t.bank, t.description, t.note, id);

export const deleteTransaction = (id: number) => db.prepare('DELETE FROM transactions WHERE id = ?').run(id);

// ---------- snapshots ----------
export const listSnapshots = (): Snapshot[] => {
  const items = db.prepare('SELECT * FROM snapshot_items ORDER BY snapshot_id, sort, id').all() as Row[];
  const bySnap = new Map<number, SnapshotItem[]>();
  for (const i of items) {
    const list = bySnap.get(Number(i.snapshot_id)) ?? [];
    list.push({
      section: i.section as SnapshotItem['section'],
      name: String(i.name),
      type: String(i.type),
      value: Number(i.value),
    });
    bySnap.set(Number(i.snapshot_id), list);
  }
  return (db.prepare('SELECT * FROM snapshots ORDER BY date').all() as Row[]).map((s) => ({
    id: Number(s.id),
    date: String(s.date),
    label: String(s.label),
    items: bySnap.get(Number(s.id)) ?? [],
  }));
};

const writeItems = (snapshotId: number, items: SnapshotItem[]) => {
  db.prepare('DELETE FROM snapshot_items WHERE snapshot_id = ?').run(snapshotId);
  const ins = db.prepare(
    'INSERT INTO snapshot_items (snapshot_id, section, name, type, value, sort) VALUES (?, ?, ?, ?, ?, ?)',
  );
  items.forEach((i, idx) => ins.run(snapshotId, i.section, i.name, i.type, i.value, idx));
};

export const insertSnapshot = (s: SnapshotInput): number =>
  tx(() => {
    const id = Number(
      db.prepare('INSERT INTO snapshots (date, label) VALUES (?, ?)').run(s.date, s.label).lastInsertRowid,
    );
    writeItems(id, s.items);
    return id;
  });

export const updateSnapshot = (id: number, s: SnapshotInput) =>
  tx(() => {
    db.prepare('UPDATE snapshots SET date = ?, label = ? WHERE id = ?').run(s.date, s.label, id);
    writeItems(id, s.items);
  });

export const deleteSnapshot = (id: number) => db.prepare('DELETE FROM snapshots WHERE id = ?').run(id);

// ---------- settings ----------
export const getSettings = (): Settings => {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'budget'").get() as Row | undefined;
  return row ? { ...DEFAULT_SETTINGS, ...JSON.parse(String(row.value)) } : DEFAULT_SETTINGS;
};

export const saveSettings = (s: Settings) =>
  db
    .prepare(
      "INSERT INTO settings (key, value) VALUES ('budget', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(JSON.stringify(s));

// ---------- misc ----------
export const listYears = (): number[] => {
  const rows = db
    .prepare(
      `SELECT DISTINCT CAST(substr(date, 1, 4) AS INTEGER) AS y FROM transactions
       UNION SELECT DISTINCT year FROM plans ORDER BY y DESC`,
    )
    .all() as Row[];
  return rows.map((r) => Number(r.y));
};
