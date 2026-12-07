/** Trading 212 helpers that need no network: ticker mapping, trades from order history, messages. */

/** The Yahoo symbol a T212 ticker most likely is: `AAPL_US_EQ` → AAPL, `VWCEd_EQ` → VWCE.DE, `EWGl_EQ` → EWG.L. */
export function guessYahooSymbol(t212Ticker: string): string | null {
  const us = /^(.+)_US_EQ$/.exec(t212Ticker);
  if (us) return us[1]!;
  const eu = /^(.+?)([ld])_EQ$/.exec(t212Ticker);
  if (eu) return `${eu[1]}${eu[2] === 'l' ? '.L' : '.DE'}`;
  return null;
}

/** Of Yahoo's candidates, the one quoted in the instrument's currency; the ticker-based guess wins ties. */
export function pickYahooSymbol(
  t212Ticker: string,
  currency: string,
  candidates: { symbol: string; currency: string }[],
): string | null {
  const ok = candidates.filter((c) => c.currency === currency);
  const guess = guessYahooSymbol(t212Ticker);
  return ok.find((c) => c.symbol === guess)?.symbol ?? ok[0]?.symbol ?? null;
}
