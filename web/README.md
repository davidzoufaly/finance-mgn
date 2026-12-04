# Kicott (web)

*Kindness Compounds*, a personal finance app, named as a nod to Warren Buffett.

Local app that replaces the "My Finance" Google Sheet. React 19 + Vite + Tailwind 4 + shadcn/ui (Radix primitives) + sonner (toasts) + lucide icons + TanStack Router/Query/Charts, Hono API, SQLite (`node:sqlite`, Node 22.5+).

```sh
npm install
npm run import:sheet          # first time: copy the Google Sheet into data/finance.db
npm run import:sheet -- --yes # later: wipe local DB and re-import
npm run dev                   # API on :8787, app on http://localhost:5173
```

- Data lives in `data/finance.db` (gitignored, real money data: never commit it).
- Import uses `../service-account.json` and `GOOGLE_SHEET_ID_PROD` from `../.env` (same as the ETL), or `--sheet <id>`.
- All spreadsheet math is in `src/lib/calc.ts` (tested in `calc.test.ts`). Money: transactions in CZK, plans and snapshots in thousands.
- `npm run lint` (oxlint), `npm run typecheck`, `npm test`, `npm run build && npm start` (serves `dist` + API on :8787).
- Try things on a copy of the DB: `FINANCE_DB=<path> npm run dev` (the API uses that file instead of `data/finance.db`).

## Ovládání / Shortcuts

- Click a field (date, description, amount, bank, category, note, plan or setting value) to edit it.
- `Enter` saves, `Esc` cancels; `Tab` / `Shift+Tab` saves and moves to the next / previous field.
- In the transaction list: `↑` / `↓` move between rows, `Enter` edits the focused row, `Delete` (or `Cmd/Ctrl+Backspace`) deletes it. Plain `Backspace` does nothing.
- Every transaction edit, delete and add shows a toast with **Zpět** for ~6 s that undoes it.
- Failed saves show a red error toast.
