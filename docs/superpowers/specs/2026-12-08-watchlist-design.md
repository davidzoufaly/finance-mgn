# Watchlist tab — design

## Why

The "tips" tab of the *My Finance (prod)* Google Sheet is a hand-kept list of trade ideas ("Snížit META o 30 %, až k
700 USD", "Koupit ASML -> M") with a status and a done date. The app should take this over: a list of stocks to act on
or keep in mind, with live data filled in by the app instead of typed by hand. Later, active items will carry the
stock-analysis skill's report, refreshed regularly (not in this scope).

## Goals

- A third tab **Watchlist** on the Portfolio page, next to Přehled and Obchody (`?view=watchlist`).
- Add an item by pasting a Yahoo Finance link (e.g. `https://finance.yahoo.com/quote/META/`). The app reads the
  ticker from it and fills in name, price, day change, currency and sector from Yahoo.
- Each item has:
  - **Akce** dropdown: Prodat (sell), Snížit (reduce), Přikoupit (accumulate), Koupit (buy).
  - **Note**: free text, the "what to do" (targets, tier S/M/L/XL, reasons).
  - **Aktivní / Pasivní** switch: Aktivní = want to act soon; Pasivní = keep in mind.
  - **Držím / Nedržím**: worked out by the app from current portfolio positions; when held, shows share count and value.
- Aktivní items listed first, then Pasivní.
- Finishing a trade moves the item to a **Hotovo** list with the date it was done (history, like the sheet's D + date).

## Non-goals

- The stock-analysis report on active items and its scheduled refresh (next step).
- Items without a ticker ("DEF stocks", "semiconductor ETF"): one row = one Yahoo symbol.
- A separate tier field: tier lives in the note.
- Importing the existing sheet rows.

## Anti-goals

- "Držím" going stale: it is never stored, always derived from the positions on each read.
- The app depending on the Google Sheet again.

## Approaches

1. **App database + derived holding + existing Yahoo service** — chosen. A new SQLite table next to trades and
   quotes; holding status computed from positions at read time; name/price/sector through `server/services/Yahoo.ts`
   and the existing quotes/profiles caches.
2. Keep the list in the Google Sheet — rejected: brings back the sheet dependency the app is replacing.
3. Store holding status on the row — rejected: wrong the day after any trade.

## Decided

- Default Akce on add: held → Přikoupit, not held → Koupit; user can change it.
- Snížit / Prodat on a stock not held shows a small warning (not an error).
- Hotovo is a list on the same tab (collapsed section under the active/passive lists); the done date is set
  automatically when the item is marked done. An item can be put back from Hotovo (builder's call).
- Marking done also saves the price and its currency on that day, so Hotovo shows what the idea was carried out
  at (builder's call; nullable columns).
- Once an item is done, the same symbol can be added again as a new item.
- Paste accepts a full Yahoo quote URL or a bare ticker; an unknown symbol is refused with a Czech error.
- Adding the same symbol twice while it is not done is refused.

## Left to the builder

- Table schema, API routes (follow `server/api.ts` schema-first style), UI component layout within the existing
  design (`components/portfolio/*`, `ui/*`). Hover hints use the chart-style `Hint`, never `title=`.
- How price/sector reuse the existing quotes and `symbol_profiles` caches.
- Matching a watchlist symbol to held positions (positions are keyed by Yahoo symbol already).
