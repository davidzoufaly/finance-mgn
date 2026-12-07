import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import type {
  Category,
  FinanceState,
  Mortgage,
  MortgageExtra,
  MortgageRate,
  Plan,
  Settings,
  SnapshotInput,
  TransactionInput,
} from '../shared/types.ts';
import { snapshotPeriod } from '../src/lib/calc.ts';
import * as repo from './db.ts';
import * as portfolio from './portfolio.ts';
import * as profiles from './profiles.ts';
import * as t212 from './t212.ts';
import { parseManualCash } from '../src/lib/manualCash.ts';
import { foreignOrigin } from '../src/lib/yahoo.ts';

// the repo's root .env (shared with the ETL, never committed) holds the Trading 212 key; read it when it exists
const envFile = resolve(dirname(fileURLToPath(import.meta.url)), '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const app = new Hono().basePath('/api');

app.onError((err, c) => c.json({ error: err.message }, 400));

// only the app itself may change data: a page on another site can't post to this local API
app.use('*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && foreignOrigin(c.req.header('origin')))
    return c.json({ error: 'Požadavek z jiné stránky.' }, 403);
  await next();
});

const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

const parseTransaction = (b: Partial<TransactionInput>): TransactionInput => {
  if (!b.kind || !['expense', 'income', 'investment'].includes(b.kind)) throw new Error('Neplatný typ.');
  if (typeof b.amount !== 'number' || !Number.isFinite(b.amount) || b.amount === 0)
    throw new Error('Částka musí být nenulové číslo.');
  // investments may be negative (a sale); expenses and incomes may not
  if (b.kind !== 'investment' && b.amount < 0) throw new Error('Částka musí být kladné číslo.');
  if (!isDate(b.date)) throw new Error('Neplatné datum.');
  if (b.kind !== 'investment' && !b.categoryId) throw new Error('Chybí kategorie.');
  if (b.kind !== 'investment' && b.categoryId) {
    const year = Number((b.date as string).slice(0, 4));
    repo.ensureCategories(year);
    if (!repo.hasCategory(year, b.categoryId))
      throw new Error(`Kategorie ${b.categoryId} v roce ${year} neexistuje.`);
  }
  return {
    kind: b.kind,
    categoryId: b.categoryId ?? null,
    amount: b.amount,
    date: b.date as string,
    bank: b.bank ?? '',
    description: b.description ?? '',
    note: b.note ?? '',
  };
};

/**
 * Settings name the "land" category by id, but ids mean different things in different years
 * (2026 "H" = Pozemek, 2025 "H" = Ostatní). Resolve it per year by the name it has in the
 * latest year; a year without such a category simply has no land category.
 */
const settingsFor = (year: number, categories: Category[]): Settings => {
  const { byYear, ...s } = repo.getSettings();
  const own = byYear?.[String(year)] ?? {};
  const latest = repo.categoryYears().at(-1);
  let land = s.landCategoryId;
  if (latest !== undefined && latest !== year) {
    const name = repo
      .listCategories(latest)
      .find((x) => x.id === s.landCategoryId)
      ?.name.toLowerCase();
    land =
      (name ? categories.find((x) => x.kind === 'expense' && x.name.toLowerCase() === name) : undefined)
        ?.id ?? '';
  }
  return {
    ...s,
    landCategoryId: own.landCategoryId ?? land,
    disposableIncomeIds: own.disposableIncomeIds ?? s.disposableIncomeIds,
    accountCategoryIds: own.accountCategoryIds ?? [],
    initialExpensePlan: own.initialExpensePlan,
  };
};

app.get('/state', (c) => {
  const year = Number(c.req.query('year')) || new Date().getFullYear();
  repo.ensureCategories(year);
  const years = repo.listYears();
  const categories = repo.listCategories(year);
  const state: FinanceState = {
    year,
    years: years.includes(year) ? years : [year, ...years].toSorted((a, b) => b - a),
    categories,
    plans: repo.listPlans(year),
    transactions: repo.listTransactions(year),
    // the app feels "at the end of the selected year": only snapshots closing that year or earlier
    // (1.1.2026 still closes 2025), so charts, milestones and budget stop there too
    snapshots: repo.listSnapshots().filter((s) => snapshotPeriod(s).year <= year),
    settings: settingsFor(year, categories),
  };
  return c.json(state);
});

// transactions
app.post('/transactions', async (c) => {
  const id = repo.insertTransaction(parseTransaction(await c.req.json()));
  return c.json({ id }, 201);
});
app.put('/transactions/:id', async (c) => {
  repo.updateTransaction(Number(c.req.param('id')), parseTransaction(await c.req.json()));
  return c.json({ ok: true });
});
app.delete('/transactions/:id', (c) => {
  repo.deleteTransaction(Number(c.req.param('id')));
  return c.json({ ok: true });
});

// categories
app.put('/categories/:year/:id', async (c) => {
  const b = (await c.req.json()) as Category;
  if (!b.name?.trim()) throw new Error('Chybí název.');
  repo.upsertCategory(Number(c.req.param('year')), { ...b, id: c.req.param('id') });
  return c.json({ ok: true });
});
app.delete('/categories/:year/:id', (c) => {
  repo.deleteCategory(Number(c.req.param('year')), c.req.param('id'));
  return c.json({ ok: true });
});

// plans
app.put('/plans/:year/:categoryId', async (c) => {
  const b = (await c.req.json()) as Partial<Plan>;
  const plan: Plan = {
    year: Number(c.req.param('year')),
    categoryId: c.req.param('categoryId'),
    realistic: Number(b.realistic ?? 0),
    negative: Number(b.negative ?? 0),
    positive: Number(b.positive ?? 0),
  };
  if ([plan.realistic, plan.negative, plan.positive].some((n) => !Number.isFinite(n)))
    throw new Error('Plán musí být číslo.');
  repo.upsertPlan(plan);
  return c.json({ ok: true });
});
app.post('/plans/:year/copy-from/:from', (c) => {
  repo.copyPlans(Number(c.req.param('from')), Number(c.req.param('year')));
  return c.json({ ok: true });
});

// snapshots
const parseSnapshot = (b: Partial<SnapshotInput>): SnapshotInput => {
  if (!isDate(b.date)) throw new Error('Neplatné datum.');
  return {
    date: b.date as string,
    label: b.label ?? '',
    items: (b.items ?? [])
      .filter((i) => i.name?.trim())
      .map((i) => ({
        section: i.section,
        name: i.name.trim(),
        type: i.type ?? '',
        value: Number(i.value) || 0,
      })),
  };
};
app.post('/snapshots', async (c) => {
  const id = repo.insertSnapshot(parseSnapshot(await c.req.json()));
  return c.json({ id }, 201);
});
app.put('/snapshots/:id', async (c) => {
  repo.updateSnapshot(Number(c.req.param('id')), parseSnapshot(await c.req.json()));
  return c.json({ ok: true });
});
app.delete('/snapshots/:id', (c) => {
  repo.deleteSnapshot(Number(c.req.param('id')));
  return c.json({ ok: true });
});

// settings
app.put('/settings', async (c) => {
  // Category references are per year: the client sends them resolved for `?year=`; store changes
  // as that year's override and keep the global defaults untouched.
  const year = Number(c.req.query('year')) || new Date().getFullYear();
  const stored = repo.getSettings();
  const b = (await c.req.json()) as Settings;
  const current = settingsFor(year, repo.listCategories(year));
  const own = { ...stored.byYear?.[String(year)] };
  if (b.landCategoryId !== undefined && b.landCategoryId !== current.landCategoryId)
    own.landCategoryId = b.landCategoryId;
  if (b.disposableIncomeIds && b.disposableIncomeIds.join() !== current.disposableIncomeIds.join())
    own.disposableIncomeIds = b.disposableIncomeIds;
  if (
    Array.isArray(b.accountCategoryIds) &&
    b.accountCategoryIds.join() !== (current.accountCategoryIds ?? []).join()
  )
    own.accountCategoryIds = b.accountCategoryIds;
  if (
    typeof b.initialExpensePlan === 'number' &&
    Number.isFinite(b.initialExpensePlan) &&
    b.initialExpensePlan !== current.initialExpensePlan
  )
    own.initialExpensePlan = b.initialExpensePlan;
  repo.saveSettings({
    ...b,
    landCategoryId: stored.landCategoryId,
    disposableIncomeIds: stored.disposableIncomeIds,
    accountCategoryIds: undefined,
    initialExpensePlan: undefined,
    byYear: { ...stored.byYear, [String(year)]: own },
  });
  return c.json({ ok: true });
});

// mortgage
const num = (v: unknown, what: string, min = 0, max = Number.POSITIVE_INFINITY) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max)
    throw new Error(`${what} musí být číslo od ${min} do ${max}.`);
  return n;
};
/** A real calendar day: the regex alone lets 2026-02-30 through. */
const isRealDate = (s: unknown): s is string => {
  if (!isDate(s)) return false;
  const [y, m, d] = (s as string).split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === s;
};
const list = <T>(v: unknown, what: string): T[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new Error(`${what}: čekám seznam.`);
  return v as T[];
};
/** 50 years; more is a typo, and the schedule would run for ages. */
const MAX_TERM_MONTHS = 600;
const parseMortgage = (b: Partial<Mortgage>): Mortgage => {
  if (!isRealDate(b.firstPayment)) throw new Error('Neplatné datum první splátky.');
  const rates = list<MortgageRate>(b.rates, 'Sazby').map((r) => {
    if (!isRealDate(r?.from)) throw new Error('Neplatné datum sazby.');
    return { from: r.from, rate: num(r.rate, 'Sazba', 0, 1) };
  });
  if (rates.length === 0) throw new Error('Chybí úroková sazba.');
  if (b.contractDate !== undefined && !isRealDate(b.contractDate)) throw new Error('Neplatné datum smlouvy.');
  return {
    principal: Math.round(num(b.principal, 'Výše úvěru', 1)),
    ...(b.contractDate ? { contractDate: b.contractDate } : {}),
    ...(b.paymentCategory?.name
      ? {
          paymentCategory: {
            parent: String(b.paymentCategory.parent ?? ''),
            name: String(b.paymentCategory.name),
          },
        }
      : {}),
    firstPayment: b.firstPayment,
    termMonths: Math.round(num(b.termMonths, 'Doba splácení (měsíce)', 1, MAX_TERM_MONTHS)),
    rates: rates.toSorted((a, c) => a.from.localeCompare(c.from)),
    extras: list<MortgageExtra>(b.extras, 'Mimořádné splátky').map((e) => {
      if (!isRealDate(e?.date)) throw new Error('Neplatné datum mimořádné splátky.');
      return {
        id: String(e.id || crypto.randomUUID()),
        date: e.date,
        amount: Math.round(num(e.amount, 'Částka')),
        note: String(e.note ?? ''),
      };
    }),
    afterExtra: b.afterExtra === 'term' ? 'term' : 'payment',
  };
};
app.get('/mortgage', (c) => c.json({ mortgage: repo.getMortgage() }));
/** Expenses booked in the mortgage's payment category, over all years (the category is found by name each year). */
app.get('/mortgage/payments', (c) => {
  const cat = repo.getMortgage()?.paymentCategory;
  if (!cat) return c.json({ payments: [] });
  const payments = repo.categoryYears().flatMap((year) => {
    const cats = repo.listCategories(year).filter((x) => x.kind === 'expense');
    const parentId = cat.parent ? cats.find((x) => !x.parentId && x.name === cat.parent)?.id : null;
    if (parentId === undefined) return [];
    const hit = cats.find((x) => x.name === cat.name && (x.parentId ?? null) === parentId);
    return hit
      ? repo.listTransactions(year).filter((t) => t.kind === 'expense' && t.categoryId === hit.id)
      : [];
  });
  return c.json({ payments });
});
app.put('/mortgage', async (c) => {
  repo.saveMortgage(parseMortgage(await c.req.json()));
  return c.json({ ok: true });
});
app.delete('/mortgage', (c) => {
  repo.saveMortgage(null);
  return c.json({ ok: true });
});

// portfolio
app.get('/portfolio', (c) => {
  const data = portfolio.portfolioData();
  if (data.stale) portfolio.refreshInBackground();
  t212.syncT212InBackground();
  // sector / region of each holding: asked once, kept for a month
  profiles.profilesInBackground(data.trades.map((t) => t.symbol));
  return c.json({ ...data, t212: t212.t212Status(), profiles: profiles.listProfiles() });
});
app.post('/portfolio/import', async (c) => {
  const text = await c.req.text();
  if (text.length > 1_000_000) throw new Error('Soubor je příliš velký.');
  return c.json(await portfolio.importCsv(text, { force: c.req.query('force') === '1' }));
});
app.post('/portfolio/cash', async (c) =>
  c.json({ id: portfolio.addManualCash(parseManualCash(await c.req.json())) }, 201),
);
app.delete('/portfolio/cash/:id', (c) => {
  portfolio.deleteManualCash(Number(c.req.param('id')));
  return c.json({ ok: true });
});
app.post('/portfolio/t212/sync', async (c) => c.json(await t212.syncT212Once()));
app.put('/portfolio/t212/mapping', async (c) => {
  const b = (await c.req.json()) as { ticker?: unknown; symbol?: unknown };
  if (typeof b.ticker !== 'string' || !b.ticker) throw new Error('Chybí ticker.');
  const symbol = typeof b.symbol === 'string' && b.symbol.trim() ? b.symbol.trim().toUpperCase() : null;
  t212.setMapping(b.ticker, symbol);
  return c.json({ ok: true });
});
app.post('/portfolio/refresh', async (c) => c.json(await portfolio.refreshAll({ force: true })));

const root = new Hono();
root.route('/', app);
if (process.env.NODE_ENV === 'production') {
  root.use('/*', serveStatic({ root: './dist' }));
  root.get('*', serveStatic({ path: './dist/index.html' }));
}

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: root.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`API on http://127.0.0.1:${port}  (db: ${repo.DB_PATH})`);
});
