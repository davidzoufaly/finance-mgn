import { Context, Effect, Layer } from 'effect';
import type {
  Category,
  FinanceState,
  Mortgage,
  Plan,
  Settings,
  SnapshotInput,
  Transaction,
  TransactionInput,
} from '../../shared/types.ts';
import { snapshotPeriod } from '../../src/lib/calc.ts';
import {
  ApiError,
  type CategoryBody,
  type MortgageBody,
  type PlanBody,
  type SnapshotBody,
  type TransactionBody,
} from '../api.ts';
import type { Repo } from '../db.ts';
import { Db } from './Db.ts';

/**
 * Settings name the "land" category by id, but ids mean different things in different years
 * (2026 "H" = Pozemek, 2025 "H" = Ostatní). Resolve it per year by the name it has in the
 * latest year; a year without such a category simply has no land category.
 */
const settingsFor = (repo: Repo, year: number, categories: Category[]): Settings => {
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

const toSnapshot = (b: typeof SnapshotBody.Type): SnapshotInput => ({
  date: b.date,
  label: b.label ?? '',
  items: (b.items ?? [])
    .filter((i) => i.name?.trim())
    .map((i) => ({
      section: i.section,
      name: i.name!.trim(),
      type: i.type ?? '',
      value: Number(i.value) || 0,
    })),
});

const toMortgage = (b: typeof MortgageBody.Type): Mortgage => ({
  principal: Math.round(b.principal),
  ...(b.contractDate ? { contractDate: b.contractDate } : {}),
  ...(b.paymentCategory?.name
    ? { paymentCategory: { parent: b.paymentCategory.parent ?? '', name: b.paymentCategory.name } }
    : {}),
  firstPayment: b.firstPayment,
  termMonths: Math.round(b.termMonths),
  rates: b.rates.toSorted((a, c) => a.from.localeCompare(c.from)),
  extras: (b.extras ?? []).map((e) => ({
    id: e.id || crypto.randomUUID(),
    date: e.date,
    amount: Math.round(e.amount),
    note: e.note ?? '',
  })),
  afterExtra: b.afterExtra === 'term' ? 'term' : 'payment',
});

const thisYear = () => new Date().getFullYear();

/** The budget app's data: categories, plans, transactions, net-worth snapshots, settings and the mortgage. */
export class Finance extends Context.Service<
  Finance,
  {
    state(year?: number): Effect.Effect<FinanceState, ApiError>;
    createTransaction(b: typeof TransactionBody.Type): Effect.Effect<number, ApiError>;
    updateTransaction(id: number, b: typeof TransactionBody.Type): Effect.Effect<void, ApiError>;
    deleteTransaction(id: number): Effect.Effect<void, ApiError>;
    saveCategory(year: number, id: string, b: typeof CategoryBody.Type): Effect.Effect<void, ApiError>;
    deleteCategory(year: number, id: string): Effect.Effect<void, ApiError>;
    savePlan(year: number, categoryId: string, b: typeof PlanBody.Type): Effect.Effect<void, ApiError>;
    copyPlans(from: number, to: number): Effect.Effect<void, ApiError>;
    createSnapshot(b: typeof SnapshotBody.Type): Effect.Effect<number, ApiError>;
    updateSnapshot(id: number, b: typeof SnapshotBody.Type): Effect.Effect<void, ApiError>;
    deleteSnapshot(id: number): Effect.Effect<void, ApiError>;
    saveSettings(year: number | undefined, b: Partial<Settings>): Effect.Effect<void, ApiError>;
    readonly mortgage: Effect.Effect<Mortgage | null, ApiError>;
    /** Expenses booked in the mortgage's payment category, over all years (found by name each year). */
    readonly mortgagePayments: Effect.Effect<Transaction[], ApiError>;
    saveMortgage(b: typeof MortgageBody.Type | null): Effect.Effect<void, ApiError>;
  }
>()('warren/Finance') {
  static readonly layer = Layer.effect(
    Finance,
    Effect.gen(function* () {
      const { repo, run } = yield* Db;

      /** The checks a schema can't do: they depend on the kind, or on the categories of that year. */
      const toTransaction = (b: typeof TransactionBody.Type) =>
        Effect.gen(function* () {
          // investments may be negative (a sale); expenses and incomes may not
          if (b.kind !== 'investment' && b.amount < 0)
            return yield* new ApiError({ error: 'Částka musí být kladné číslo.' });
          if (b.kind !== 'investment') {
            if (!b.categoryId) return yield* new ApiError({ error: 'Chybí kategorie.' });
            const year = Number(b.date.slice(0, 4));
            const categoryId = b.categoryId;
            const known = yield* run(() => {
              repo.ensureCategories(year);
              return repo.hasCategory(year, categoryId);
            });
            if (!known)
              return yield* new ApiError({ error: `Kategorie ${categoryId} v roce ${year} neexistuje.` });
          }
          return {
            kind: b.kind,
            categoryId: b.categoryId ?? null,
            amount: b.amount,
            date: b.date,
            bank: b.bank ?? '',
            description: b.description ?? '',
            note: b.note ?? '',
          } satisfies TransactionInput;
        });

      return Finance.of({
        state: (requested) =>
          run(() => {
            const year = requested ?? thisYear();
            repo.ensureCategories(year);
            const years = repo.listYears();
            const categories = repo.listCategories(year);
            return {
              year,
              years: years.includes(year) ? years : [year, ...years].toSorted((a, b) => b - a),
              categories,
              plans: repo.listPlans(year),
              transactions: repo.listTransactions(year),
              // the app feels "at the end of the selected year": only snapshots closing that year or earlier
              // (1.1.2026 still closes 2025), so charts, milestones and budget stop there too
              snapshots: repo.listSnapshots().filter((s) => snapshotPeriod(s).year <= year),
              settings: settingsFor(repo, year, categories),
            };
          }),

        createTransaction: (b) =>
          toTransaction(b).pipe(Effect.flatMap((t) => run(() => repo.insertTransaction(t)))),
        updateTransaction: (id, b) =>
          toTransaction(b).pipe(
            Effect.flatMap((t) => Effect.asVoid(run(() => repo.updateTransaction(id, t)))),
          ),
        deleteTransaction: (id) => Effect.asVoid(run(() => repo.deleteTransaction(id))),

        saveCategory: (year, id, b) =>
          Effect.asVoid(run(() => repo.upsertCategory(year, { ...b, parentId: b.parentId, id }))),
        deleteCategory: (year, id) => run(() => repo.deleteCategory(year, id)),

        savePlan: (year, categoryId, b) => {
          const plan: Plan = {
            year,
            categoryId,
            realistic: b.realistic ?? 0,
            negative: b.negative ?? 0,
            positive: b.positive ?? 0,
          };
          return Effect.asVoid(run(() => repo.upsertPlan(plan)));
        },
        copyPlans: (from, to) => run(() => repo.copyPlans(from, to)),

        createSnapshot: (b) => run(() => repo.insertSnapshot(toSnapshot(b))),
        updateSnapshot: (id, b) => run(() => repo.updateSnapshot(id, toSnapshot(b))),
        deleteSnapshot: (id) => Effect.asVoid(run(() => repo.deleteSnapshot(id))),

        // Category references are per year: the client sends them resolved for `?year=`; store changes
        // as that year's override and keep the global defaults untouched.
        saveSettings: (requested, b) =>
          Effect.asVoid(
            run(() => {
              const year = requested ?? thisYear();
              const stored = repo.getSettings();
              const current = settingsFor(repo, year, repo.listCategories(year));
              const own = { ...stored.byYear?.[String(year)] };
              if (b.landCategoryId !== undefined && b.landCategoryId !== current.landCategoryId)
                own.landCategoryId = b.landCategoryId;
              if (
                b.disposableIncomeIds &&
                b.disposableIncomeIds.join() !== current.disposableIncomeIds.join()
              )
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
              return repo.saveSettings({
                ...(b as Settings),
                landCategoryId: stored.landCategoryId,
                disposableIncomeIds: stored.disposableIncomeIds,
                accountCategoryIds: undefined,
                initialExpensePlan: undefined,
                byYear: { ...stored.byYear, [String(year)]: own },
              });
            }),
          ),

        mortgage: run(() => repo.getMortgage()),
        mortgagePayments: run(() => {
          const cat = repo.getMortgage()?.paymentCategory;
          if (!cat) return [];
          return repo.categoryYears().flatMap((year) => {
            const cats = repo.listCategories(year).filter((x) => x.kind === 'expense');
            const parentId = cat.parent ? cats.find((x) => !x.parentId && x.name === cat.parent)?.id : null;
            if (parentId === undefined) return [];
            const hit = cats.find((x) => x.name === cat.name && (x.parentId ?? null) === parentId);
            return hit
              ? repo.listTransactions(year).filter((t) => t.kind === 'expense' && t.categoryId === hit.id)
              : [];
          });
        }),
        saveMortgage: (b) => Effect.asVoid(run(() => repo.saveMortgage(b ? toMortgage(b) : null))),
      });
    }),
  );
}
