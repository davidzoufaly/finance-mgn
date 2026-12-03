# Web app redesign: Wallet-style UI, inline editing, spending by category

Date: 2026-12-03
App: `web/` (React 19, Vite, Tailwind 4, TanStack Router/Query, Hono, SQLite)

## Why

The local web app replaced the "My Finance" Google Sheet, but today it is worse to use than the sheet:

- Editing a transaction is slow: hover a row, click "upravit", a form opens.
- You can't see at a glance how much goes to which category.
- It looks like a spreadsheet dump: monospace font, square boxes, ~40 tiny KPI tiles.

Goal: an app David *prefers* over the sheet for daily use.

## Goals

1. **Edit a transaction right away.** Click a field in a row, type, done. No form, no modal.
2. **See spending by category** for a month or the year: one big number, a share-of-total bar, month bars, category list; tap a category to see its transactions.
3. **New look:** dark, smooth, modern, Apple-like, in the "Wallet" style picked in the mockup (option B): black background, soft rounded cards, big numbers, pill navigation, SF system font, coloured category icons.

## Non-goals

- No changes to the ETL in `src/` or to how data gets into the DB.
- No changes to the money math in `web/src/lib/calc.ts` (it is tested and matches the sheet). New views may add new pure functions next to it.
- No new pages beyond what exists, apart from the new spending view.
- No mobile app; desktop browser first. It should not break on a narrow window.

## Anti-goals (a failure even if it "works")

- Numbers that differ from the sheet / current `calc.ts`.
- Editing that loses data silently (failed save without a visible error, or a typo saved with no undo).
- Generic "admin dashboard" look (grey sidebars, default shadcn white cards). It must feel like Apple Wallet / Screen Time.
- Slower than the sheet: any edit must feel instant.

## Approaches considered

1. **Restyle existing components by hand.** Fastest, no new deps, but every widget (dropdowns, popovers, segmented controls) is built from scratch.
2. **Rebuild the screens on a UI kit (shadcn/ui on Radix + Tailwind 4).** ← **picked by David.** Accessible, polished parts (popover, command/combobox, dialog, tabs, toast) out of the box; we theme them hard to the Wallet look. Costs new deps and more rewrite.

## Decided

- **Style: mockup B "Wallet".** Reference: `.superpowers/brainstorm/25358-1796331255/content/look.html` (option B).
  - Background `#000`, cards `#1c1c1e`, raised `#2c2c2e`, separators `#2c2c2e`/`#3a3a3c`, text `#f5f5f7`, secondary `#8e8e93`.
  - Apple system colours: blue `#0a84ff` (accent/focus), green `#30d158` (income/good), red `#ff453a` (over plan/bad), orange `#ff9f0a`, purple `#bf5af2`, teal `#64d2ff`.
  - Font: `-apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui`; tabular numbers for all money.
  - Radius 14–18 px on cards, pills for nav and chips. Subtle motion (150–250 ms ease-out) on hover, open, save.
  - Top pill navigation centred (Přehled · Výdaje · Příjmy · Transakce · Rozpočet · Majetek) + year picker.
- **UI kit: shadcn/ui** (copied components, Radix primitives, Tailwind 4, `lucide-react` icons). Themed via CSS variables to the colours above. Remove the old `field`/`btn` utilities once nothing uses them.
- **Keep:** Hono API, SQLite, TanStack Router + Query, `calc.ts` and its tests, URL search params for filters and year.

## Screens

### Výdaje (and Příjmy, same component with `kind`)

Default view is the new spending view; the existing plan-vs-reality table stays as a second tab ("Plán") so nothing is lost.

- Period switch: segmented control **Měsíc / Rok**, with prev/next arrows for the month. Stored in URL.
- Hero: total for the period, big; under it the change vs. average month (Měsíc) or vs. plan YTD (Rok), green if better, red if worse.
- Stacked colour bar: share of each top-level category.
- Card "Po měsících": 12 month bars for the year, current/selected month highlighted; click a bar → selects that month.
- Card "Kategorie": top-level categories sorted by amount, each with icon, name, amount, thin progress bar vs. its plan for the period (red when over). Click → expands to sub-categories; click a sub/category → its transactions list (same inline-editable list as Transakce, filtered).

### Transakce

- Wallet-style list (icon · description · category/bank under it · amount right), grouped by day with a day header.
- **Inline editing:** click description, amount, date, bank or category → that field becomes an input in place. Enter or blur saves, Esc cancels, Tab moves to the next field. Category opens a searchable popover (shadcn Command) grouped by parent category.
- Saves are optimistic (TanStack Query) with a toast on error that rolls back. Delete via a row menu, with an "Zpět" (undo) toast instead of `confirm()`.
- Quick-add row at the top (always visible), defaults: today, last used bank, kind from filter.
- Filters: kind pills, category, month, search; as today, kept in the URL.
- Keyboard: ↑/↓ moves between rows, Enter starts editing the focused row.

### Přehled (confirmed by David)

Every number from today's page stays. Only the key ones show up front: hero with net worth and its growth vs. goal, 3–4 key cards (spent vs. plan YTD, income vs. plan YTD, saved this month vs. save goal, budget/reserve), one income-vs-expense chart. The rest sits in collapsible sections, one per group (Výdaje, Příjmy, Úspory, Investice, Majetek, Rozpočet), each opened with a chevron (arrow) on its header. Open/closed state is remembered (localStorage).

### Rozpočet, Majetek

Same data and behaviour as today, restyled with the new components (cards, inputs, tables in Wallet style). Inline editing where they already edit (plans, snapshots) uses the same click-to-edit pattern.

## Data / API changes

- Category colour + icon: needed for the Wallet look. Builder's call whether to derive them on the client (fixed palette by top-level category order, icon by a small id→icon map) or store them in the `categories` table. Prefer client-side first; no migration.
- Transaction PUT already exists; optimistic edits use it. No new endpoints expected except maybe a lightweight `PATCH` if the builder wants single-field updates.

## Number rules (Claude's call, to match the sheet)

- All period totals come from the same logic as `planVsReality` in `calc.ts`; the Výdaje view must equal the "Plán" tab for the same period.
- Rok hero compares against the table's `ytdPR` (YTD actual vs. plan YTD, exactly as the table does today).
- Měsíc hero "vs. average month" = average of this year's closed months (`closedMonths`), like "AVG M" on Přehled.
- Category plan bars use the `realistic` plan only: realistic/12 for Měsíc, plan YTD for Rok.
- Výdaje counts kind `expense` only; investments are not spending. Uncategorised transactions are not in the totals (same as the table); if any exist, show a separate "Nezařazeno" row under the list, outside the hero total, so they can be fixed with one click.

## Undo (Claude's call)

Every saved inline edit and every delete shows a toast with "Zpět" for ~6 s. Zpět re-saves the previous transaction (full PUT with the old values; no PATCH needed).

## Charts

Builder's call: keep `@tanstack/charts` restyled, or switch to shadcn's chart (Recharts). Whichever looks closer to Apple Screen Time bars with less code.

## Left to the builder

- Exact component list from shadcn, file layout under `web/src/components/ui/`.
- Category icon mapping and palette order.
- Animation details.
- Tests: keep `calc.test.ts` green; add tests for any new pure functions (period totals, month averages); a smoke test of inline edit if cheap.

## Done when

- `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` pass in `web/`.
- Totals in the new Výdaje view match the existing plan-vs-reality table for the same period.
- A transaction can be edited (any field) with one click + typing + Enter, and the change survives a reload.
