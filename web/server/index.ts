import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import type { Category, FinanceState, Plan, Settings, SnapshotInput, TransactionInput } from '../shared/types.ts';
import * as repo from './db.ts';

const app = new Hono().basePath('/api');

app.onError((err, c) => c.json({ error: err.message }, 400));

const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

const parseTransaction = (b: Partial<TransactionInput>): TransactionInput => {
  if (!b.kind || !['expense', 'income', 'investment'].includes(b.kind)) throw new Error('Neplatný typ.');
  if (typeof b.amount !== 'number' || !Number.isFinite(b.amount) || b.amount <= 0)
    throw new Error('Částka musí být kladné číslo.');
  if (!isDate(b.date)) throw new Error('Neplatné datum.');
  if (b.kind !== 'investment' && !b.categoryId) throw new Error('Chybí kategorie.');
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

app.get('/state', (c) => {
  const year = Number(c.req.query('year')) || new Date().getFullYear();
  const years = repo.listYears();
  const state: FinanceState = {
    year,
    years: years.includes(year) ? years : [year, ...years].toSorted((a, b) => b - a),
    categories: repo.listCategories(),
    plans: repo.listPlans(year),
    transactions: repo.listTransactions(year),
    snapshots: repo.listSnapshots(),
    settings: repo.getSettings(),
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
app.put('/categories/:id', async (c) => {
  const b = (await c.req.json()) as Category;
  if (!b.name?.trim()) throw new Error('Chybí název.');
  repo.upsertCategory({ ...b, id: c.req.param('id') });
  return c.json({ ok: true });
});
app.delete('/categories/:id', (c) => {
  repo.deleteCategory(c.req.param('id'));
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
      .map((i) => ({ section: i.section, name: i.name.trim(), type: i.type ?? '', value: Number(i.value) || 0 })),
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
  repo.saveSettings((await c.req.json()) as Settings);
  return c.json({ ok: true });
});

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
