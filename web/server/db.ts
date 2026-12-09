import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  type Category,
  DEFAULT_SETTINGS,
  type Mortgage,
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

type Row = Record<string, unknown>;

/**
 * Categories are per year: the sheet reuses ids (e.g. "H") with different meanings across years.
 * v1 had a global `categories(id)`; migrate it in place, assigning existing categories to the
 * year their plans/transactions belong to.
 */
const migrate = (db: DatabaseSync) => {
  const cols = db.prepare("SELECT name FROM pragma_table_info('categories')").all() as Row[];
  if (cols.length === 0 || cols.some((c) => c.name === 'year')) return;
  const yr = db
    .prepare(
      `SELECT COALESCE((SELECT MAX(year) FROM plans),
                       (SELECT MAX(CAST(substr(date, 1, 4) AS INTEGER)) FROM transactions),
                       CAST(strftime('%Y', 'now') AS INTEGER)) AS y`,
    )
    .get() as Row;
  const year = Number(yr.y);
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN');
  try {
    db.exec(`
      ALTER TABLE categories RENAME TO categories_v1;
      ALTER TABLE plans RENAME TO plans_v1;
      ALTER TABLE transactions RENAME TO transactions_v1;
      DROP INDEX IF EXISTS tx_date;
    `);
    createTables(db);
    db.prepare(
      `INSERT INTO categories (year, id, kind, parent_id, name, sort)
       SELECT ?, id, kind, parent_id, name, sort FROM categories_v1`,
    ).run(year);
    // plans of other years (if any) need their categories too
    db.exec(`
      INSERT OR IGNORE INTO categories (year, id, kind, parent_id, name, sort)
      SELECT p.year, c.id, c.kind, c.parent_id, c.name, c.sort
      FROM (SELECT DISTINCT year FROM plans_v1) p CROSS JOIN categories_v1 c;
      INSERT INTO plans SELECT year, category_id, realistic, negative, positive FROM plans_v1;
      INSERT INTO transactions SELECT id, kind, category_id, amount, date, bank, description, note FROM transactions_v1;
      DROP TABLE plans_v1; DROP TABLE transactions_v1; DROP TABLE categories_v1;
    `);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
};

function createTables(db: DatabaseSync) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    year INTEGER NOT NULL,
    id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('expense', 'income')),
    parent_id TEXT,
    name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (year, id)
  );

  CREATE TABLE IF NOT EXISTS plans (
    year INTEGER NOT NULL,
    category_id TEXT NOT NULL,
    realistic REAL NOT NULL DEFAULT 0,
    negative REAL NOT NULL DEFAULT 0,
    positive REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (year, category_id),
    FOREIGN KEY (year, category_id) REFERENCES categories(year, id) ON DELETE CASCADE
  );

  -- category_id refers to categories(year = year of date, id); checked in the API
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('expense', 'income', 'investment')),
    category_id TEXT,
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

  -- portfolio: trades (Fio export, Trading 212) and a Yahoo price cache
  CREATE TABLE IF NOT EXISTS trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    broker TEXT NOT NULL,
    symbol TEXT NOT NULL,
    date TEXT NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
    quantity REAL NOT NULL,
    price REAL NOT NULL,
    currency TEXT NOT NULL DEFAULT '',
    fee REAL NOT NULL DEFAULT 0,
    fee_currency TEXT NOT NULL DEFAULT '',
    fee_estimated INTEGER NOT NULL DEFAULT 0,
    external_key TEXT
  );
  CREATE INDEX IF NOT EXISTS trades_symbol ON trades(symbol);

  CREATE TABLE IF NOT EXISTS quotes (
    symbol TEXT PRIMARY KEY,
    price REAL NOT NULL,
    previous_close REAL,
    currency TEXT NOT NULL DEFAULT '',
    price_divisor REAL NOT NULL DEFAULT 1,
    fetched_at TEXT NOT NULL
  );

  -- what each holding is (sector, country / a fund's sector weights) from Yahoo; profile NULL = Yahoo had none
  CREATE TABLE IF NOT EXISTS symbol_profiles (
    symbol TEXT PRIMARY KEY,
    profile TEXT,
    fetched_at TEXT NOT NULL
  );

  -- the last failed / unknown Yahoo attempt per symbol, so it isn't asked again right away
  CREATE TABLE IF NOT EXISTS price_attempts (
    symbol TEXT PRIMARY KEY,
    attempted_at TEXT NOT NULL,
    result TEXT NOT NULL CHECK (result IN ('failed', 'unknown'))
  );

  CREATE TABLE IF NOT EXISTS price_history (
    symbol TEXT NOT NULL,
    date TEXT NOT NULL,
    close REAL NOT NULL,
    PRIMARY KEY (symbol, date)
  );

  -- Trading 212: instruments seen in positions/orders with their Yahoo symbol, and sync state
  CREATE TABLE IF NOT EXISTS t212_instruments (
    ticker TEXT PRIMARY KEY,
    isin TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    currency TEXT NOT NULL DEFAULT '',
    yahoo TEXT,
    yahoo_auto INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS t212_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);
}

/** Opens the database file and brings its schema up to date (plain sync code: the Effect `Db` service wraps it). */
export function openDatabase(path = DB_PATH): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  createTables(db);
  // portfolio additions after the first release: the broker's own exchange rate per trade, stock splits,
  // and one row per T212 fill even when two syncs overlap
  const tradeCols = (db.prepare("SELECT name FROM pragma_table_info('trades')").all() as Row[]).map(
    (c) => c.name,
  );
  if (!tradeCols.includes('fx_czk')) db.exec('ALTER TABLE trades ADD COLUMN fx_czk REAL');
  if (!tradeCols.includes('time')) {
    // the time of day orders trades of one day; T212 fills already stored get theirs on the next full history read
    db.exec('ALTER TABLE trades ADD COLUMN time TEXT');
    db.exec("DELETE FROM t212_state WHERE key IN ('history_complete', 'history_cursor')");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS price_splits (
      symbol TEXT NOT NULL,
      date TEXT NOT NULL,
      ratio REAL NOT NULL,
      PRIMARY KEY (symbol, date)
    );
    CREATE TABLE IF NOT EXISTS price_splits_checked (symbol TEXT PRIMARY KEY);
    -- dividends, their withholding tax, broker fees, spin-off cash (signed, in their currency)
    CREATE TABLE IF NOT EXISTS cash_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      broker TEXT NOT NULL,
      symbol TEXT NOT NULL DEFAULT '',
      date TEXT NOT NULL,
      kind TEXT NOT NULL,
      amount REAL NOT NULL,
      currency TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS trades_external ON trades(source, external_key) WHERE external_key IS NOT NULL;
  `);
  // T212 dividends are keyed like its fills, so a re-sync never doubles them
  if (
    !(db.prepare("SELECT name FROM pragma_table_info('cash_events')").all() as Row[]).some(
      (c) => c.name === 'external_key',
    )
  )
    db.exec('ALTER TABLE cash_events ADD COLUMN external_key TEXT');
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS cash_external ON cash_events(source, external_key) WHERE external_key IS NOT NULL',
  );
  if (
    !(db.prepare("SELECT name FROM pragma_table_info('cash_events')").all() as Row[]).some(
      (c) => c.name === 'note',
    )
  )
    db.exec("ALTER TABLE cash_events ADD COLUMN note TEXT NOT NULL DEFAULT ''");
  // stocks to act on or keep in mind; a done item keeps the day's price, and a symbol is open at most once
  db.exec(`
    CREATE TABLE IF NOT EXISTS watchlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('sell', 'reduce', 'accumulate', 'buy')),
      note TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      added_at TEXT NOT NULL,
      done_at TEXT,
      done_price REAL,
      done_currency TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS watchlist_open ON watchlist(symbol) WHERE done_at IS NULL;
  `);
  // the order of the active list (lower = higher priority); existing items keep the order they were added in
  if (
    !(db.prepare("SELECT name FROM pragma_table_info('watchlist')").all() as Row[]).some((c) => c.name === 'position')
  ) {
    db.exec('ALTER TABLE watchlist ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE watchlist SET position = id');
  }
  // the price to act at, typed in by hand (instrument currency); null until set
  if (
    !(db.prepare("SELECT name FROM pragma_table_info('watchlist')").all() as Row[]).some(
      (c) => c.name === 'target_price',
    )
  )
    db.exec('ALTER TABLE watchlist ADD COLUMN target_price REAL');
  // Strategie → Obecné: general money rules, a list in order (the investing rules live in the skill's STRATEGY.md)
  db.exec('CREATE TABLE IF NOT EXISTS strategy_general (position INTEGER PRIMARY KEY, text TEXT NOT NULL)');
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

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

/** Runs `fn` in one transaction (or in the one already open). */
export const transaction = <T>(db: DatabaseSync, fn: () => T): T => {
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

/** The finance tables' queries, on an open database. Sync, like node:sqlite itself. */
export function makeRepo(db: DatabaseSync) {
  const tx = <T>(fn: () => T): T => transaction(db, fn);

  // ---------- categories (per year) ----------
  const listCategories = (year: number): Category[] =>
    db.prepare('SELECT * FROM categories WHERE year = ? ORDER BY kind, sort, id').all(year).map(toCategory);

  const categoryYears = (): number[] =>
    (db.prepare('SELECT DISTINCT year FROM categories ORDER BY year').all() as Row[]).map((r) =>
      Number(r.year),
    );

  const hasCategory = (year: number, id: string): boolean =>
    !!db.prepare('SELECT 1 FROM categories WHERE year = ? AND id = ?').get(year, id);

  const upsertCategory = (year: number, c: Category) =>
    db
      .prepare(
        `INSERT INTO categories (year, id, kind, parent_id, name, sort) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(year, id) DO UPDATE SET kind = excluded.kind, parent_id = excluded.parent_id,
         name = excluded.name, sort = excluded.sort`,
      )
      .run(year, c.id, c.kind, c.parentId, c.name, c.sort);

  const deleteCategory = (year: number, id: string) => {
    const used = db
      .prepare('SELECT COUNT(*) AS n FROM transactions WHERE category_id = ? AND date >= ? AND date <= ?')
      .get(id, `${year}-01-01`, `${year}-12-31`) as Row;
    const children = db
      .prepare('SELECT COUNT(*) AS n FROM categories WHERE year = ? AND parent_id = ?')
      .get(year, id) as Row;
    if (Number(used.n) > 0 || Number(children.n) > 0) {
      throw new Error('Kategorie se používá (transakce nebo podkategorie).');
    }
    db.prepare('DELETE FROM categories WHERE year = ? AND id = ?').run(year, id);
  };

  /** Copy the category list of `from` into `to` (ids already in `to` are kept). */
  const copyCategories = (from: number, to: number) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO categories (year, id, kind, parent_id, name, sort)
         SELECT ?, id, kind, parent_id, name, sort FROM categories WHERE year = ?`,
      )
      .run(to, from);

  /** A year with no categories yet inherits them from the closest earlier year (else the closest later one). */
  const ensureCategories = (year: number) => {
    const years = categoryYears();
    if (years.length === 0 || years.includes(year)) return;
    const source = years.filter((y) => y < year).at(-1) ?? years[0];
    if (source !== undefined) copyCategories(source, year);
  };

  // ---------- plans ----------
  const listPlans = (year: number): Plan[] =>
    db.prepare('SELECT * FROM plans WHERE year = ?').all(year).map(toPlan);

  const upsertPlan = (p: Plan) =>
    db
      .prepare(
        `INSERT INTO plans (year, category_id, realistic, negative, positive) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(year, category_id) DO UPDATE SET realistic = excluded.realistic,
         negative = excluded.negative, positive = excluded.positive`,
      )
      .run(p.year, p.categoryId, p.realistic, p.negative, p.positive);

  const copyPlans = (from: number, to: number) =>
    tx(() => {
      copyCategories(from, to);
      db.prepare(
        `INSERT OR IGNORE INTO plans (year, category_id, realistic, negative, positive)
         SELECT ?, category_id, realistic, negative, positive FROM plans WHERE year = ?`,
      ).run(to, from);
    });

  // ---------- transactions ----------
  const listTransactions = (year: number): Transaction[] =>
    db
      .prepare('SELECT * FROM transactions WHERE date >= ? AND date <= ? ORDER BY date DESC, id DESC')
      .all(`${year}-01-01`, `${year}-12-31`)
      .map(toTransaction);

  const insertTransaction = (t: TransactionInput): number =>
    Number(
      db
        .prepare(
          'INSERT INTO transactions (kind, category_id, amount, date, bank, description, note) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(t.kind, t.categoryId, t.amount, t.date, t.bank, t.description, t.note).lastInsertRowid,
    );

  const updateTransaction = (id: number, t: TransactionInput) =>
    db
      .prepare(
        'UPDATE transactions SET kind = ?, category_id = ?, amount = ?, date = ?, bank = ?, description = ?, note = ? WHERE id = ?',
      )
      .run(t.kind, t.categoryId, t.amount, t.date, t.bank, t.description, t.note, id);

  const deleteTransaction = (id: number) => db.prepare('DELETE FROM transactions WHERE id = ?').run(id);

  // ---------- snapshots ----------
  const listSnapshots = (): Snapshot[] => {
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

  const insertSnapshot = (s: SnapshotInput): number =>
    tx(() => {
      const id = Number(
        db.prepare('INSERT INTO snapshots (date, label) VALUES (?, ?)').run(s.date, s.label).lastInsertRowid,
      );
      writeItems(id, s.items);
      return id;
    });

  const updateSnapshot = (id: number, s: SnapshotInput) =>
    tx(() => {
      db.prepare('UPDATE snapshots SET date = ?, label = ? WHERE id = ?').run(s.date, s.label, id);
      writeItems(id, s.items);
    });

  const deleteSnapshot = (id: number) => db.prepare('DELETE FROM snapshots WHERE id = ?').run(id);

  // ---------- settings ----------
  const getSettings = (): Settings => {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'budget'").get() as Row | undefined;
    return row ? { ...DEFAULT_SETTINGS, ...JSON.parse(String(row.value)) } : DEFAULT_SETTINGS;
  };

  const saveSettings = (s: Settings) =>
    db
      .prepare(
        "INSERT INTO settings (key, value) VALUES ('budget', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(JSON.stringify(s));

  // ---------- mortgage ----------
  const getMortgage = (): Mortgage | null => {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'mortgage'").get() as Row | undefined;
    return row ? (JSON.parse(String(row.value)) as Mortgage) : null;
  };

  const saveMortgage = (m: Mortgage | null) =>
    m
      ? db
          .prepare(
            "INSERT INTO settings (key, value) VALUES ('mortgage', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          )
          .run(JSON.stringify(m))
      : db.prepare("DELETE FROM settings WHERE key = 'mortgage'").run();

  // ---------- misc ----------
  const listYears = (): number[] => {
    const rows = db
      .prepare(
        `SELECT DISTINCT CAST(substr(date, 1, 4) AS INTEGER) AS y FROM transactions
         UNION SELECT DISTINCT year FROM plans UNION SELECT DISTINCT year FROM categories ORDER BY y DESC`,
      )
      .all() as Row[];
    return rows.map((r) => Number(r.y));
  };

  return {
    db,
    tx,
    listCategories,
    categoryYears,
    hasCategory,
    upsertCategory,
    deleteCategory,
    copyCategories,
    ensureCategories,
    listPlans,
    upsertPlan,
    copyPlans,
    listTransactions,
    insertTransaction,
    updateTransaction,
    deleteTransaction,
    listSnapshots,
    insertSnapshot,
    updateSnapshot,
    deleteSnapshot,
    getSettings,
    saveSettings,
    getMortgage,
    saveMortgage,
    listYears,
  };
}

export type Repo = ReturnType<typeof makeRepo>;
