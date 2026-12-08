# Watchlist Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Watchlist tab on the Portfolio page: paste a Yahoo link, the app fills in the stock's data and whether it's held; each item has an action, a note, an active/passive switch, and moves to Hotovo when done.

**Architecture:** One new SQLite table `watchlist` with a sync store (`server/store/watchlist.ts`) beside the portfolio store. Items ride along in the existing `GET /portfolio` payload (`PortfolioData.watchlist`); open watchlist symbols join `neededSymbols()` so the existing price refresh and profile fetch cover them. Holding status is never stored: the page derives it from `buildPositions` with a pure helper in `src/lib/watchlist.ts`.

**Tech Stack:** React 19, TanStack Router/Query, Effect 4 HttpApi, node:sqlite, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-watchlist-design.md`

## Global Constraints

- UI copy in Czech. Actions shown as: Prodat (sell), Snížit (reduce), Přikoupit (accumulate), Koupit (buy). Switch labels: Aktivní / Pasivní. Holding labels: Držím / Nedržím. Done list: Hotovo.
- Hover hints use the chart-style `Hint` (`src/components/ui/hint.tsx`), never `title=`.
- API follows `server/api.ts` style: schema-first bodies, failures as `ApiError` with a Czech message.
- "Držím" is never stored; always derived from positions.
- Tab lives at `?view=watchlist`.
- Run from `web/`: `npm test`, `npm run typecheck`, `npm run lint`.

## Review Focus

1. Yahoo link variants (`uk.finance.yahoo.com/quote/BMW.DE?p=BMW.DE`, `/quote/META/news/`, `/quote/%5EGSPC/`, a bare `meta` with spaces) → all give the right upper-case symbol. Test in Task 1.
2. Yahoo down or symbol unknown while adding → Czech error, nothing saved. Test in Task 3 (manual curl) + store refuses nothing silently.
3. A stock held at two brokers (Fio + T212) → one row, quantities and Kč values summed. Test in Task 1.
4. No quote yet / `previousClose` NaN → row shows "—" for price or day change, never `NaN`. Test in Task 1.
5. Same symbol added twice: refused while the first is open (case-insensitive), allowed after it's in Hotovo. Test in Task 2.

---

### Task 1: Types and pure watchlist logic

**Files:**
- Modify: `web/shared/types.ts` (add types; add `watchlist?: WatchItem[]` to `PortfolioData`)
- Create: `web/src/lib/watchlist.ts`
- Test: `web/src/lib/watchlist.test.ts`

**Interfaces:**
- Produces (in `shared/types.ts`):
  ```ts
  export type WatchAction = 'sell' | 'reduce' | 'accumulate' | 'buy';
  export interface WatchItem {
    id: number; symbol: string; action: WatchAction; note: string; active: boolean;
    addedAt: string;            // YYYY-MM-DD
    doneAt: string | null;      // YYYY-MM-DD, null while open
    donePrice: number | null; doneCurrency: string | null;
  }
  ```
- Produces (in `src/lib/watchlist.ts`):
  - `parseYahooSymbol(input: string): string | null` — symbol from a Yahoo quote URL (any `*.yahoo.com` host, path `/quote/<SYM>/...`, URL-decoded) or a bare ticker (`/^[A-Za-z0-9.^=-]{1,20}$/` after trim); upper-cased; `null` otherwise.
  - `defaultAction(held: boolean): WatchAction` — held → `'accumulate'`, else `'buy'`.
  - `ACTION_LABEL: Record<WatchAction, string>` — the Czech labels above.
  - `interface WatchRow { item: WatchItem; name?: string; sector?: string; price?: number; currency?: string; dayChange?: number /* fraction */; heldQty: number; heldValue?: number /* Kč */; warn: boolean }`
  - `watchRows(items: WatchItem[], open: Position[], quotes: Record<string, Quote>, profiles: Record<string, SymbolProfile>): { active: WatchRow[]; passive: WatchRow[]; done: WatchRow[] }` — `warn` = action is `sell`/`reduce` and `heldQty === 0`; active/passive keep input order of open items; done sorted by `doneAt` newest first. `price`/`dayChange` undefined when quote missing or not finite.

- [ ] **Step 1: Write the failing tests** in `src/lib/watchlist.test.ts`:
  - `parseYahooSymbol`: `'https://finance.yahoo.com/quote/META/'` → `'META'`; `'https://uk.finance.yahoo.com/quote/BMW.DE?p=BMW.DE'` → `'BMW.DE'`; `'https://finance.yahoo.com/quote/SU.PA/news/'` → `'SU.PA'`; `'https://finance.yahoo.com/quote/%5EGSPC/'` → `'^GSPC'`; `'  meta '` → `'META'`; `'https://google.com/quote/META'` → `null`; `'hello world'` → `null`; `''` → `null`.
  - `defaultAction(true)` → `'accumulate'`, `defaultAction(false)` → `'buy'`.
  - `watchRows`: two open positions of `'NVDA'` (brokers `fio` and `t212`, qty 10 and 5, value 1000 and 500) → one row `heldQty 15`, `heldValue 1500`; an item `'ASML'` with action `'reduce'` and no position → `warn: true`, `heldQty: 0`; quote with `previousClose: NaN` → `dayChange` undefined; no quote → `price` undefined; items split into `active`, `passive`, `done` by `active`/`doneAt`; done ordered newest `doneAt` first.

- [ ] **Step 2: Run** `npm test -- watchlist` — expect FAIL (module not found).
- [ ] **Step 3: Implement** the types and `src/lib/watchlist.ts` per the Interfaces block. Use `new URL()` in a try/catch for URLs.
- [ ] **Step 4: Run** `npm test -- watchlist` — expect PASS. `npm run typecheck` — clean.
- [ ] **Step 5: Commit** — `git add web/shared/types.ts web/src/lib/watchlist.ts web/src/lib/watchlist.test.ts docs/superpowers/specs/2026-12-08-watchlist-design.md docs/superpowers/plans/2026-12-08-watchlist.md && git commit -m "feat(web): watchlist types and logic"`

### Task 2: Table and store

**Files:**
- Modify: `web/server/db.ts` (create table in `openDatabase`, after the `cash_events` block)
- Create: `web/server/store/watchlist.ts`
- Modify: `web/server/services/Db.ts` (add `watchlist: WatchlistStore`)
- Modify: `web/vitest.config.ts` (include `server/**/*.test.ts`)
- Test: `web/server/store/watchlist.test.ts`

**Interfaces:**
- Consumes: `WatchItem`, `WatchAction` (Task 1).
- Produces:
  ```sql
  CREATE TABLE IF NOT EXISTS watchlist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('sell','reduce','accumulate','buy')),
    note TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    added_at TEXT NOT NULL,
    done_at TEXT, done_price REAL, done_currency TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS watchlist_open ON watchlist(symbol) WHERE done_at IS NULL;
  ```
  `makeWatchlistStore(db: DatabaseSync)` → `WatchlistStore` with:
  - `list(): WatchItem[]` (by `id`)
  - `openSymbols(): string[]`
  - `add(symbol: string, action: WatchAction, today: string): number` — throws `Error('<SYM> už na watchlistu je.')` when an open item has that symbol.
  - `update(id: number, patch: { action?: WatchAction; note?: string; active?: boolean }): void`
  - `markDone(id: number, today: string): void` — sets `done_at`, and `done_price`/`done_currency` from the `quotes` row for the symbol (null when none).
  - `reopen(id: number): void` — clears the three done columns; throws `Error('<SYM> už na watchlistu je.')` if another open item has the symbol.
  - `remove(id: number): void`
  - Each mutating method throws `Error('Položka nenalezena.')` for an unknown id.

- [ ] **Step 1: Write the failing tests** in `server/store/watchlist.test.ts`, on `openDatabase(':memory:')`: add returns an id and `list()` shows it with `active: true`, `note: ''`, `doneAt: null`; adding `'META'` twice throws `'META už na watchlistu je.'`; after `markDone` the same symbol can be added again; `markDone` with a `quotes` row (price 690, currency `'USD'`) stores `donePrice 690`, `doneCurrency 'USD'`, and without one stores `null`; `reopen` while another open `'META'` exists throws; `update` changes note/action/active; `remove` on an unknown id throws `'Položka nenalezena.'`.
- [ ] **Step 2: Run** `npm test -- store/watchlist` — expect FAIL.
- [ ] **Step 3: Implement** table, store, Db wiring, vitest include. Callers upper-case symbols before `add`, so the unique index is enough for case-insensitivity.
- [ ] **Step 4: Run** `npm test` — all PASS. `npm run typecheck` — clean.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): watchlist table and store"`

### Task 3: API and portfolio wiring

**Files:**
- Modify: `web/server/api.ts` (bodies + endpoints in `PortfolioGroup`)
- Modify: `web/server/http.ts` (handlers)
- Modify: `web/server/services/Portfolio.ts` (`addWatch`)
- Modify: `web/server/store/portfolio.ts` (`heldSymbols()`, watchlist in `portfolioData`, open watchlist symbols in `neededSymbols`)

**Interfaces:**
- Consumes: `WatchlistStore` via `db.watchlist` (Task 2); `parseYahooSymbol`, `defaultAction` (Task 1).
- Produces endpoints (all under `/api/portfolio`):
  - `POST /watchlist` body `{ input: string }` → `{ id }` (201)
  - `PUT /watchlist/:id` body `{ action?: WatchAction; note?: string; active?: boolean }` → `{ ok }`
  - `POST /watchlist/:id/done` → `{ ok }`
  - `POST /watchlist/:id/reopen` → `{ ok }`
  - `DELETE /watchlist/:id` → `{ ok }`
  - `GET /portfolio` now carries `watchlist: WatchItem[]`; profiles fetched for trade symbols + `openSymbols()`.
- `Portfolio.addWatch(input: string): Effect<number, ApiError>`: `parseYahooSymbol` → else `ApiError('Vlož odkaz z Yahoo Finance nebo ticker.')`; `refresh([symbol])` → `unknown` contains it → `ApiError('Yahoo symbol <SYM> nezná.')`, `failed` → `ApiError('Yahoo teď neodpovídá, zkus to za chvíli.')`; then `add(symbol, defaultAction(heldSymbols().includes(symbol)), today)`.
- `heldSymbols(): string[]` — extract the existing `qty`/`held` computation from `portfolioData` and reuse it there.
- `WatchPatchBody` note capped at 2000 chars (`'Poznámka je moc dlouhá.'`).

- [ ] **Step 1: Implement** the endpoints, handlers, `addWatch`, store changes.
- [ ] **Step 2: Run** `npm run typecheck && npm test && npm run lint` — clean.
- [ ] **Step 3: Verify by hand** with `npm run dev:api` and an empty `FINANCE_DB=/private/tmp/…/wl.db` (scratchpad path):
  - `curl -s -XPOST localhost:<port>/api/portfolio/watchlist -H 'content-type: application/json' -d '{"input":"https://finance.yahoo.com/quote/ASML/"}'` → `{"id":1}`
  - same again → 400 `ASML už na watchlistu je.`
  - `{"input":"ZZZZQQ"}` → 400 `Yahoo symbol ZZZZQQ nezná.`
  - `{"input":"hello world"}` → 400 `Vlož odkaz z Yahoo Finance nebo ticker.`
  - `GET /api/portfolio` → `watchlist` has ASML and `quotes.ASML` exists.
  - `POST /watchlist/1/done` → `GET` shows `doneAt` and `donePrice`.
- [ ] **Step 4: Commit** — `git commit -m "feat(web): watchlist API"`

### Task 4: The Watchlist tab

**Files:**
- Modify: `web/src/lib/api.ts` (hooks)
- Create: `web/src/components/portfolio/WatchlistTab.tsx`
- Modify: `web/src/routes/portfolio.tsx` (third tab, `view: 'watchlist'` in `validateSearch` and `onValueChange`)

**Interfaces:**
- Consumes: `watchRows`, `ACTION_LABEL`, `WatchRow` (Task 1); endpoints (Task 3); `buildPositions(data, asOf, today).open`.
- Produces hooks: `useAddWatch()` (`mutationFn: (input: string)`), `useUpdateWatch()` (`{ id, patch }`), `useWatchDone()`, `useWatchReopen()`, `useDeleteWatch()` (each `(id: number)`). All invalidate `['portfolio']` and `toast.error(e.message)` on error; `useAddWatch` toasts `'Přidáno na watchlist'`.
- `WatchlistTab({ data, asOf, today }: { data: PortfolioData; asOf: string; today: string })`.

Layout (per spec sketch): an input + "Přidat" button on top (clears on success). Sections **Aktivní**, **Pasivní**, then **Hotovo** collapsed (`ui/collapsible`). Each open row: symbol, name (sector under it, small), price + currency, day change (green/red, "—" when undefined), Držím `<qty> ks · <Kč>` or Nedržím, Akce `NativeSelect`, note as `InlineField` (`components/tx/InlineField.tsx`), Aktivní/Pasivní toggle, "Hotovo" button, delete. `warn` shows a small warning icon with a `Hint`: "Tuhle akcii nedržíš." Done rows: symbol, name, action label, `doneAt`, `donePrice` + currency, note, "Vrátit" and delete. Empty state: "Zatím nic. Vlož odkaz z Yahoo Finance." Rows scroll sideways on mobile like `Positions.tsx`.

- [ ] **Step 1: Implement** hooks, component, route tab.
- [ ] **Step 2: Run** `npm run typecheck && npm test && npm run lint` — clean.
- [ ] **Step 3: Verify in the app** (`npm run dev`, use the `run` skill): add `https://finance.yahoo.com/quote/ASML/` → row under Aktivní, Nedržím, Koupit; add a held symbol → Držím with qty, Přikoupit; switch action to Snížit on ASML → warning shows; edit note, reload → kept; toggle Pasivní → moves section; Hotovo → appears in Hotovo with date and price; Vrátit → back. Screenshot desktop and mobile width.
- [ ] **Step 4: Commit** — `git commit -m "feat(web): watchlist tab on Portfolio"`
