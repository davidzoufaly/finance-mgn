# Web Redesign (Wallet style, inline editing, spending by category) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the `web/` UI on shadcn/ui in a dark Apple-Wallet style, with click-to-edit transactions and a "where my money goes" view per category.

**Architecture:** Data layer (Hono API, SQLite, `src/lib/calc.ts`) stays. New pure modules (`spending.ts`, `categoryStyle.ts`, `txEdit.ts`) feed new screens built from shadcn components themed with CSS variables. Transaction edits are optimistic TanStack Query mutations with an undo toast.

**Tech Stack:** React 19, Vite 8, Tailwind 4, TanStack Router/Query, shadcn/ui (Radix, cmdk, sonner, lucide-react), Vitest, oxlint. All commands run in `web/`.

**Spec:** `docs/superpowers/specs/2026-12-03-web-redesign-design.md` (read it first; mockup B referenced there is the visual target).

## Global Constraints

- Colours: bg `#000`, card `#1c1c1e`, raised `#2c2c2e`, separator `#2c2c2e`/`#3a3a3c`, text `#f5f5f7`, secondary `#8e8e93`; blue `#0a84ff` (accent/focus), green `#30d158` (income/good), red `#ff453a` (over plan/bad), orange `#ff9f0a`, purple `#bf5af2`, teal `#64d2ff`.
- Font: `-apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif`; `tabular-nums` on every money value.
- Radius 14–18 px on cards; pills for nav and chips; motion 150–250 ms ease-out.
- UI copy stays Czech, as today.
- `calc.ts` math is not changed; `calc.test.ts` stays green.
- Výdaje counts kind `expense` only. Totals must equal the "Plán" tab (`planVsReality`) for the same period.
- Every inline edit and every delete shows a toast with "Zpět" for ~6 s; Zpět re-PUTs the old transaction (or re-POSTs a deleted one).
- Never commit `web/data/*.db*`.
- Done = `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` pass in `web/`.

## Review Focus

1. **Czech number typing:** user types `1 284,50` or `1284.5` or `1 284 Kč` in the amount field → saved as 1284.5; empty/garbage/≤0 → field shows error, nothing saved. Test in Task 3 (`parseAmount`).
2. **Save fails (API down / 400):** optimistic value rolls back, red toast with the server message. Test in Task 4 (`applyTxEdit`/rollback helper).
3. **Editing the date into another year:** the row disappears from the current year's list without a crash, toast still offers Zpět. Test in Task 4 (`applyTxEdit` removes rows whose year ≠ state year).
4. **Month with no data / future month / year with no plans:** hero shows `0 Kč`, comparison shows `—` (not `NaN %` / `Infinity`), bars render empty. Test in Task 2 (`spendingFor` on empty state and future month).
5. **Money booked directly on a parent category with children:** counts in the parent total and shows as its own "(přímo)" line when expanded, so the sum of the visible lines equals the parent. Test in Task 2.

---

### Task 0: Commit the existing app as a baseline

`web/` is untracked today. Commit it as-is before changing anything, so every later diff is reviewable.

**Files:** all of `web/` except gitignored (`node_modules`, `dist`, `data/*.db*`); `biome.json` (ignores `web/**`); `.gitignore` (`.superpowers/`); the spec and this plan.

- [ ] **Step 1:** `git status --short web | grep -E '\.db'` → Expected: no output.
- [ ] **Step 2:** `npm run typecheck && npm test` → Expected: pass (if it fails, note it in the commit body; do not fix here).
- [ ] **Step 3: Commit**
```bash
git add web biome.json .gitignore docs/superpowers
git commit -m "chore(web): add local web app baseline, redesign spec and plan"
```

### Task 1: shadcn foundation + Wallet theme + app shell

**Files:**
- Modify: `web/package.json`, `web/vite.config.ts` (alias `@` → `./src`), `web/tsconfig.json` (`paths: {"@/*": ["./src/*"]}`, `baseUrl: "."`), `web/src/index.css`, `web/src/main.tsx` (mount `<Toaster />`), `web/src/routes/__root.tsx`
- Create: `web/components.json`, `web/src/lib/utils.ts` (`cn`), `web/src/components/ui/*` via shadcn CLI: `button card input popover command select tabs collapsible dropdown-menu sonner tooltip skeleton badge separator`
- Create: `web/src/components/shell/Nav.tsx`, `web/src/components/shell/PageHeader.tsx`

**Interfaces:**
- Produces: `cn(...classes)`; shadcn components at `@/components/ui/<name>`; `PageHeader({ title, eyebrow?, actions? })`; Tailwind theme tokens `bg-background bg-card bg-raised text-foreground text-muted-foreground border-separator` and colour tokens `blue green red orange purple teal` (e.g. `text-green`, `bg-red/15`).

- [ ] **Step 1:** Install: `npx shadcn@latest init` (style new-york, base colour neutral, CSS vars yes), then `npx shadcn@latest add <list above>`. Ensure `lucide-react`, `sonner`, `cmdk`, `clsx`, `tailwind-merge`, `class-variance-authority` land in `dependencies`.
- [ ] **Step 2:** Rewrite `index.css` `@theme`/`:root` with the Global Constraints colours and font; keep the old tokens (`paper`, `ink`, `c1`, `moss`, `clay`, `rule`, …) temporarily as aliases to the new values so untouched pages still render; `html { color-scheme: dark; font-size: 14px }`.
- [ ] **Step 3:** `__root.tsx`: centred pill nav (Přehled · Výdaje · Příjmy · Transakce · Rozpočet · Majetek), active pill `bg-card text-foreground`, year picker as shadcn `Select` on the right; content max-width ~1100 px centred. Keep `retainSearchParams(['year'])`.
- [ ] **Step 4:** `npm run typecheck && npm run lint && npm run build` → Expected: pass.
- [ ] **Step 5:** `npm run dev`, open http://localhost:5173 → every existing page renders on the black background with the new nav (layouts inside may still look old).
- [ ] **Step 6: Commit** `feat(web): shadcn foundation, wallet theme and pill navigation`

### Task 2: Spending math (`spending.ts`)

**Files:**
- Create: `web/src/lib/spending.ts`, `web/src/lib/spending.test.ts`

**Interfaces:**
- Consumes: `planVsReality`, `PRTable`, `PRRow`, `closedMonths` from `calc.ts`.
- Produces:
```ts
export type Period = { kind: 'month'; month: number /* 1-12 */ } | { kind: 'year' };
export interface SpendLine {
  id: string; name: string; parentId: string | null;
  amount: number;          // CZK (not thousands) for the period
  plan: number;            // CZK for the period: realistic/12 (month) or realistic/12*closedMonths (year)
  ratio: number;           // amount/plan, NaN when plan = 0
  share: number;           // amount / total, 0 when total = 0
  children: SpendLine[];   // empty for leaves; includes a "(přímo)" line for money booked on the parent
}
export interface Spending {
  total: number;                         // CZK, equals PRTable.total for the period
  compare: number;                       // month: total/avgClosedMonth - 1; year: total.ytdPR - 1; NaN if not computable
  compareLabel: string;                  // 'vs. průměr měsíce' | 'vs. plán YTD'
  months: number[];                      // 12 totals in CZK (for the month bars)
  lines: SpendLine[];                    // top-level, sorted by amount desc, zero-amount lines last
}
export function spendingFor(table: PRTable, period: Period, closed: number): Spending;
export function uncategorized(txs: Transaction[], kind: 'expense' | 'income', period: Period): Transaction[];
```
Note `calc.ts` works in thousands; convert with `* 1000` once here.

- [ ] **Step 1: Write failing tests** in `spending.test.ts` with a hand-built state (categories A with kids A1,A2; B leaf; plans A1=120, A2=60, B=240 (thousands); transactions in Jan/Mar; one on parent A directly; one uncategorized; one investment):
  - `year total equals planVsReality total.ytd*1000`
  - `month total equals planVsReality total.months[m-1]*1000`
  - `month plan is realistic/12*1000`: B line in month 3 → `plan === 20000`
  - `year plan uses closed months`: closed=3 → B plan `60000`
  - `parent with direct money has a (přímo) child and children sum to parent`
  - `compare month vs average of closed months`: expected value computed by hand
  - `empty state gives total 0 and compare NaN` (no `Infinity`)
  - `future month gives 0 total and NaN compare`
  - `uncategorized returns only kind-matching, category-less txs in the period`
  - `investments never counted`
- [ ] **Step 2:** `npx vitest run src/lib/spending.test.ts` → Expected: FAIL (module not found).
- [ ] **Step 3:** Implement in `spending.ts`. Average month = `sum(months[0..closed-1]) / closed` (closed = `closedMonths(year, today)`), NaN when `closed === 0`.
- [ ] **Step 4:** `npx vitest run` → Expected: all pass, `calc.test.ts` included.
- [ ] **Step 5: Commit** `feat(web): spending-by-category math`

### Task 3: Category style + edit helpers

**Files:**
- Create: `web/src/lib/categoryStyle.ts`, `web/src/lib/txEdit.ts`, `web/src/lib/txEdit.test.ts`, `web/src/lib/categoryStyle.test.ts`

**Interfaces:**
- Produces:
```ts
// categoryStyle.ts
export const PALETTE = ['#ff9f0a', '#30d158', '#0a84ff', '#bf5af2', '#64d2ff', '#ff375f', '#ffd60a', '#5e5ce6', '#ac8e68', '#66d4cf'] as const;
export function categoryStyle(categoryId: string | null, categories: Category[]): { color: string; icon: LucideIcon };
// colour = PALETTE[index of its top-level parent among same-kind parents sorted by `sort`, modulo length]
// icon = ICONS[top-level id] ?? keyword match on name (bydlení→Home, jídlo/potraviny→ShoppingCart, doprava/auto→Car,
//   zábava→PartyPopper, zdraví→HeartPulse, oblečení→Shirt, děti→Baby, dovolená/cest→Plane, vzdělání→GraduationCap,
//   dárky→Gift, mzda/výplata→Wallet) ?? Circle; uncategorized → '#8e8e93' + HelpCircle; investment → '#64d2ff' + TrendingUp

// txEdit.ts
export function parseAmount(input: string): number | null;   // '1 284,50' → 1284.5, '1284.5' → 1284.5, '1 284 Kč' → 1284, '' / 'abc' / '0' / '-5' → null
export function groupByDay(txs: Transaction[]): { date: string; total: number; items: Transaction[] }[]; // date desc, items id desc; total = expenses negative, incomes positive, investments negative
export type TxField = 'date' | 'description' | 'amount' | 'bank' | 'categoryId' | 'note';
export function withField(t: Transaction, field: TxField, raw: string): { ok: true; tx: Transaction } | { ok: false; error: string };
// date must be YYYY-MM-DD; amount via parseAmount; error copy: 'Neplatná částka.' / 'Neplatné datum.'
```
- [ ] **Step 1: Write failing tests** for every example in the comments above, plus: `colour is stable for the same category`, `child gets its parent's colour`, `groupByDay sums signed totals per day`.
- [ ] **Step 2:** `npx vitest run src/lib/txEdit.test.ts src/lib/categoryStyle.test.ts` → FAIL.
- [ ] **Step 3:** Implement both files.
- [ ] **Step 4:** `npx vitest run` → PASS.
- [ ] **Step 5: Commit** `feat(web): category colours/icons and inline-edit helpers`

### Task 4: Optimistic transaction mutations with undo

**Files:**
- Modify: `web/src/lib/api.ts`
- Create: `web/src/lib/optimistic.ts`, `web/src/lib/optimistic.test.ts`

**Interfaces:**
- Produces:
```ts
// optimistic.ts (pure, tested)
export function applyTxEdit(state: FinanceState, tx: Transaction): FinanceState;   // replace by id; drop it if tx.date year ≠ state.year
export function applyTxDelete(state: FinanceState, id: number): FinanceState;
export function applyTxAdd(state: FinanceState, tx: Transaction): FinanceState;     // tempId negative; skip if other year
// api.ts
export const useUpdateTransaction: () => { update(next: Transaction, prev: Transaction): void };
export const useRemoveTransaction: () => { remove(tx: Transaction): void };
export const useAddTransaction: () => { add(input: TransactionInput): Promise<void> };
```
`update`: `setQueryData(['state', year], applyTxEdit)`, PUT, on error restore snapshot + `toast.error(message)`; on success `toast('Uloženo', { action: { label: 'Zpět', onClick: () => update(prev, next) }, duration: 6000 })` and invalidate `['state']`. `remove`: same pattern, Zpět = POST `prev` without id. Keep the old `useSaveTransaction`/`useDeleteTransaction` until Task 6 removes their last users.

- [ ] **Step 1: Write failing tests:** `applyTxEdit replaces by id`, `applyTxEdit drops tx moved to another year`, `applyTxDelete removes`, `applyTxAdd adds only same-year`, `inputs are not mutated` (deep-equal original after call).
- [ ] **Step 2:** `npx vitest run src/lib/optimistic.test.ts` → FAIL.
- [ ] **Step 3:** Implement `optimistic.ts` and the three hooks.
- [ ] **Step 4:** `npx vitest run && npm run typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(web): optimistic transaction edits with undo toast`

### Task 5: Inline-edit transaction list components

**Files:**
- Create: `web/src/components/tx/InlineField.tsx`, `web/src/components/tx/CategoryPicker.tsx`, `web/src/components/tx/TxRow.tsx`, `web/src/components/tx/TxList.tsx`, `web/src/components/tx/QuickAdd.tsx`, `web/src/components/tx/CategoryIcon.tsx`

**Interfaces:**
- Consumes: `withField`, `groupByDay`, `parseAmount` (Task 3), `categoryStyle` (Task 3), `useUpdateTransaction`/`useRemoveTransaction`/`useAddTransaction` (Task 4).
- Produces:
```ts
InlineField({ value: string; display: ReactNode; type: 'text' | 'amount' | 'date'; label: string; onCommit(raw: string): string | null /* error or null */; className? })
CategoryPicker({ kind: TransactionKind; categories: Category[]; value: string | null; onChange(id: string): void; trigger: ReactNode })
TxRow({ tx: Transaction; categories: Category[]; focused: boolean })
TxList({ transactions: Transaction[]; categories: Category[]; showQuickAdd?: boolean; defaults?: Partial<TransactionInput> })
CategoryIcon({ categoryId: string | null; kind: TransactionKind; categories: Category[]; size?: number })
```
Behaviour (from spec): row = icon · description (big) · "category · bank" under it · signed amount right (income green `+`, expense `−`). Click a field → input in place, autofocus + select. Enter/blur commit, Esc cancel, Tab → next field in the row (description → amount → date → bank → category). Invalid value: red ring + error text under the field, nothing saved. Category opens `Popover` + `Command` grouped by parent with search. Day header: date (`fdate`, e.g. "Čt 27. 11.") left, day total right. List keyboard: ↑/↓ moves a focus ring between rows, Enter starts editing description; Delete key or row `DropdownMenu` → "Smazat" (no `confirm()`). QuickAdd: one always-visible row (kind pills, description, amount, category, date default today, bank default = last used, remembered in `localStorage['lastBank']`); Enter adds and clears.

- [ ] **Step 1:** Build the components.
- [ ] **Step 2:** `npm run typecheck && npm run lint` → PASS.
- [ ] **Step 3:** Temporarily render `<TxList>` on `/transakce` and check by hand in `npm run dev`: edit description, amount (`1 284,50`), date, bank, category with mouse and with keyboard only; Esc cancels; bad amount shows error; reload keeps the change; Zpět restores; delete + Zpět restores.
- [ ] **Step 4: Commit** `feat(web): inline-editable transaction list`

### Task 6: Transakce page

**Files:**
- Modify: `web/src/routes/transakce.tsx` (replace table + `TxForm` with `TxList`), `web/src/lib/api.ts` (remove `useSaveTransaction`/`useDeleteTransaction` if unused)

**Interfaces:**
- Consumes: `TxList`, `PageHeader`. Search params unchanged: `kind`, `category`, `month`, `q`.

- [ ] **Step 1:** Header: title "Transakce", under it count + signed sum of filtered rows. Filter bar: kind as shadcn `Tabs` pills (Vše/Výdaje/Příjmy/Investice), category `CategoryPicker` (with "Všechny"), month `Select`, search `Input` with lucide `Search` icon. `TxList` with `showQuickAdd` and `defaults.kind` from the filter. Empty state: soft card "Nic tu není" + hint.
- [ ] **Step 2:** `npm run typecheck && npm run lint && npm test` → PASS.
- [ ] **Step 3:** Manual check: filters still work and survive reload (URL); edit a filtered row so it no longer matches → it leaves the list.
- [ ] **Step 4: Commit** `feat(web): wallet-style transactions page with inline editing`

### Task 7: Výdaje / Příjmy spending view

**Files:**
- Create: `web/src/components/spending/SpendingView.tsx`, `web/src/components/spending/StackBar.tsx`, `web/src/components/spending/MonthBars.tsx`, `web/src/components/spending/CategoryList.tsx`
- Modify: `web/src/routes/vydaje.tsx`, `web/src/routes/prijmy.tsx`, `web/src/components/PlanReality.tsx` (restyle only: shadcn `Card`, separators, `text-red`/`text-green` cells instead of `bg-*-soft`, no logic change)

**Interfaces:**
- Consumes: `spendingFor`, `uncategorized`, `Period` (Task 2); `categoryStyle`, `CategoryIcon` (Tasks 3/5); `TxList` (Task 5).
- Produces: route search for `/vydaje` and `/prijmy`: `{ tab?: 'prehled' | 'plan'; period?: 'month' | 'year'; month?: number; cat?: string }`. Defaults: `tab=prehled`, `period=month`, `month` = current month (or 12 for past years).
- `SpendingView({ kind: 'expense' | 'income' })`.

Layout (mockup B): `Tabs` Přehled/Plán at top right of header. Přehled: segmented Měsíc/Rok + ‹ › month arrows; hero label (month name + year, or year) + big total (`fczk`) + compare line (`fpct(compare)` + `compareLabel`; expense: green when < 0, red when > 0; income reversed; `—` when NaN). `StackBar` 14 px rounded, one segment per top-level line coloured by `categoryStyle`, tooltip with name + amount + share. Two cards: left "Po měsících" (`MonthBars`: 12 rounded bars, selected month orange gradient, click → `period=month&month=n`), right "Kategorie" (`CategoryList`: icon, name, amount, thin bar = `min(ratio,1)` width, red + red amount when `ratio > 1`; click parent → expand children; click any line → sets `cat`, shows `TxList` filtered to that category + period under the cards). If `uncategorized(...)` is non-empty: a "Nezařazeno · N" row at the bottom, grey, click → shows those transactions (fix category inline). Plán tab: existing `PlanReality`.

- [ ] **Step 1:** Build components and routes.
- [ ] **Step 2:** `npm run typecheck && npm run lint && npm test` → PASS.
- [ ] **Step 3:** Manual check: for 3 different months and for Rok, hero total equals the "Celkem" figure on the Plán tab for the same period (Plán tab is in thousands); empty future month shows `0 Kč` and `—`; Příjmy colours reversed.
- [ ] **Step 4: Commit** `feat(web): spending-by-category view for expenses and incomes`

### Task 8: Přehled with key numbers up front and collapsible groups

**Files:**
- Modify: `web/src/routes/index.tsx`, `web/src/components/ui.tsx` (restyle `KpiStrip`/`Stat` to Wallet cards; keep their props), `web/src/components/charts.tsx` (restyle: card background, Apple colours via `--ts-chart-*`, no gridlines clutter)
- Create: `web/src/components/shell/Section.tsx`

**Interfaces:**
- Produces: `Section({ id: string; title: string; summary?: ReactNode; defaultOpen?: boolean; children })` — shadcn `Collapsible`, chevron rotates, open state in `localStorage['section:' + id]`.

Up front: hero "Čisté jmění" = `o.netWorth` total + growth vs goal (`o.growth`); 4 key cards: Výdaje YTD vs plán YTD, Příjmy YTD vs plán YTD, Ušetřeno tento měsíc vs cíl (`o.savings`), Rozpočet/rezerva (`o.budget`); one chart Příjmy vs Výdaje by month (`o.monthly`). Then `Section`s, all closed by default: Výdaje, Příjmy, Úspory, Investice, Majetek, Rozpočet — each containing exactly the KPI strips and charts that exist on today's page for that group (move, don't drop; each `summary` shows that group's one headline number).

- [ ] **Step 1:** Before editing, list every `KpiStrip` cell label and chart on today's page into a scratch checklist.
- [ ] **Step 2:** Rebuild the page.
- [ ] **Step 3:** Tick the checklist against the new page with all sections open → every label/chart is present.
- [ ] **Step 4:** `npm run typecheck && npm run lint && npm test` → PASS.
- [ ] **Step 5: Commit** `feat(web): overview with key numbers and collapsible sections`

### Task 9: Rozpočet + Majetek restyle, remove old styling

**Files:**
- Modify: `web/src/routes/rozpocet.tsx`, `web/src/routes/majetek.tsx`, `web/src/components/ui.tsx` (`EditableNumber` → same look/behaviour as `InlineField`: click, type, Enter/blur, Esc; accept Czech decimals via `parseAmount`-style parsing but allowing 0 and negatives), `web/src/index.css` (delete `field`/`btn*`/`eyebrow` utilities and the old token aliases once `grep -rn "field\b\|btn-\|paper\|ink-\|clay\|moss\|\bc1\b" src` finds no users)

- [ ] **Step 1:** Restyle both pages with `Card`, `Input`, `Button`, `Separator`; same data, same actions.
- [ ] **Step 2:** Remove the old utilities/aliases; fix every remaining user.
- [ ] **Step 3:** `npm run lint && npm run typecheck && npm test && npm run build` → all PASS.
- [ ] **Step 4:** Manual: edit a plan number, a setting (%), add/edit/delete a snapshot → saved after reload.
- [ ] **Step 5: Commit** `feat(web): restyle budget and assets, drop legacy styles`

### Task 10: Final check

- [ ] **Step 1:** `npm run lint && npm run typecheck && npm test && npm run build` → PASS (paste output).
- [ ] **Step 2:** `npm run build && npm start`, open http://127.0.0.1:8787 → every page loads; screenshots of Přehled, Výdaje, Transakce saved to the scratchpad for David.
- [ ] **Step 3:** Spec "Done when" list ticked: totals match Plán tab; one click + type + Enter edits any field and survives reload.
- [ ] **Step 4:** Update `web/README.md` (stack line: add shadcn/ui; mention inline editing shortcuts). Commit `docs(web): readme for redesigned app`.
