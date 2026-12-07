# Warren (web)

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

## Portfolio

The **Portfolio** tab tracks investments at two brokers and compares them with the market (MSCI World `EUNL.DE`
and S&P 500 `SXR8.DE`, "same money, same days"). Prices, FX rates and stock splits come from Yahoo Finance
(unofficial chart endpoint, cached in the DB; the page works from the cache when Yahoo is down).

| Source | How it gets in | What it brings |
|---|---|---|
| **Fio e-Broker** | the `/fio-ebroker-export` Claude skill → `npm run import:fio` (or the **Importovat obchody** button) | trades, currency conversions, dividends, withholding tax, fees, spin-offs; cash per currency (`Fio_penize_*.csv`) |
| **Trading 212** | live, read-only API key in the root `.env` | orders, dividends, positions, free cash |
| **Yahoo profiles** | asked by the server in the background, kept 30 days (`symbol_profiles`) | a stock's sector and country, a fund's sector weights: the **Odvětví** / **Region** switch above the heatmap |

The Yahoo Finance portfolio CSV import was removed: the Fio export has everything it had, with real fees and
exchange rates. A Yahoo file is turned away with a pointer to the Fio export.

### Fio: export and import

1. In Claude (with Claude in Chrome), log in to Fio e-Broker and run **`/fio-ebroker-export`**. It downloads
   `Fio_obchody_<od>-<do>.csv` (trades) and `Fio_penize_<datum>.csv` (cash) into your Downloads folder.
2. With the app running (`npm run dev`), import it:
   ```sh
   npm run import:fio                       # the newest ~/Downloads/Fio_obchody_*.csv and Fio_penize_*.csv
   npm run import:fio -- path/to/file.csv   # a given file (either kind)
   npm run import:fio -- --force            # even when the file looks shorter than what is stored
   ```
   or click **Importovat obchody** on the Portfolio page and pick the file. Both print / toast what came in.
3. Repeat whenever you trade. An import **replaces** the Fio data, so nothing doubles. The trades part and the
   dividends part are replaced separately, and only when the file has them: an export of trades only
   (`TYPES` in the skill) keeps the stored dividends, and the other way round. A file with fewer trades, or starting later,
   than what is stored is refused (the skill was probably cut short, e.g. an expired login); re-export it, or
   use `--force` when it is meant. Dividends typed in with **Přidat ručně** (Obchody tab, e.g. ČEZ paid by its
   paying agent) are never replaced by an import.
4. The cash file (`Datum;Čas;Měna;Celkem;Na cestě;…`, one row per currency) replaces the stored Fio balances:
   only the latest export counts. Its `Celkem` per currency shows in the **Hotovost** card next to the T212
   cash, converted to Kč at today's rate. The Fio export has no Kč deposits, so cash can't be derived from the
   trades file: export it again to refresh it.

What the app reads from the export (format defined by the skill: `;`-separated, UTF-8 with BOM, decimal comma,
quoted fields may hold `;`):

| `Typ` | Used as |
|---|---|
| `Nákup` / `Prodej` | a trade: `Cena` per share, `Počet`, `Měna`, the fee from `Poplatky <měna>` |
| `Směna měn` | the Kč rate of the trade booked at the same `Datum` + `Čas` (exact Kč cost incl. Fio's spread); trades without one use Yahoo's daily rate |
| `Spin-off (připsání akcií)` | a buy of the new shares at 0 (e.g. SFGYY from SONY) |
| `Dividenda`, `Daň z dividendy`, `Oprava daně z dividendy` | dividend income and its tax, in Kč at the day's rate |
| `ADR poplatek`, `Vrácení poplatku FINRA`, `Kompenzace spin-off` | fees, refunds and spin-off cash |
| `Převod USD` | ignored (moving cash, not a result) |

- **Splits** are not in the export: the app applies Yahoo's split events to Fio and Trading 212 trades
  (NVDA 285 $ in 2021 → 28,5 $ and 10× the shares). Yahoo's spin-off price adjustments (IBM/Kyndryl
  1046:1000) are not share splits and are ignored.
- **Symbols**: Fio codes are translated to Yahoo symbols in `src/lib/fioCsv.ts` (`BAACSG` → `CSG.PR`, `BMW` in
  EUR → `BMW.DE`, `BRK B` → `BRK-B`). **Ticker changes** are not in the export either: add them to `RENAMED`
  there (e.g. `'FB*': 'META'`), and Prague codes that aren't just "BAA" + ticker to `PRAGUE`
  (`CZGCE` → `COLT`, `GECBA` → `MONET`).
- **Dividends** after tax count in **Zisk celkem** and in the return p.a. (money received back). The
  benchmarks follow exactly the investor's money in and out: a dividend taken out (Fio) leaves the benchmark
  too, and a reinvested one (Trading 212 auto-reinvest) nets out against its purchase, so it isn't new money.

### Trading 212

1. In the Trading 212 app: Settings → API → create a key with read scopes, at least `account`, `portfolio`,
   `history:orders`, `history:dividends`, and no order / pie write scopes.
2. Put it in the repo's root `.env` (gitignored, shared with the ETL; the server reads it, the browser never sees it):
   ```sh
   T212_API_KEY=...
   T212_API_SECRET=...
   ```
3. `npm run dev` restarts the API when the root `.env` changes (restart `npm run dev` once after pulling this change). The page syncs on open (at most every 15 min) and with
   **Synchronizovat**. Without a key the Trading 212 panel simply doesn't show; a long order history is fetched over a few syncs within T212's rate limit. Each T212
   ticker gets a Yahoo symbol automatically (from the ticker and the ISIN); fix one in the Trading 212 panel.
