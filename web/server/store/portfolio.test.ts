import { describe, expect, it } from 'vitest';
import { openDatabase } from '../db.ts';
import { makePortfolioStore } from './portfolio.ts';
import { makeWatchlistStore } from './watchlist.ts';

describe('portfolio data', () => {
  it("leaves watchlist-only symbols' price history out of the page's payload", () => {
    const db = openDatabase(':memory:');
    const close = db.prepare('INSERT INTO price_history (symbol, date, close) VALUES (?, ?, ?)');
    close.run('ASML', '2026-12-04', 1300);
    close.run('EUNL.DE', '2026-12-04', 100);
    makeWatchlistStore(db).add('ASML', 'buy', '2026-12-08');
    const store = makePortfolioStore(db);
    expect(store.neededSymbols()).toContain('ASML');
    const { history } = store.portfolioData();
    expect(history.ASML).toBeUndefined();
    expect(history['EUNL.DE']).toBeDefined();
  });
});
