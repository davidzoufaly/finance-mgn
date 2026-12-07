import type { SymbolProfile } from '../shared/types.ts';
import { parseProfile } from '../src/lib/profiles.ts';
import { db } from './db.ts';

type Row = Record<string, unknown>;

/**
 * Yahoo's profile of each holding (sector, country, a fund's sector weights), for the sector and region
 * views. Its quoteSummary endpoint needs a session cookie and a "crumb"; both are fetched once and reused.
 * A profile is asked for again after 30 days, a missing one after a day.
 */
const UA = { 'user-agent': 'Mozilla/5.0' };
const TIMEOUT_MS = 8000;
const FRESH_MS = 30 * 86_400_000;
const RETRY_MS = 86_400_000;

let session: { cookie: string; crumb: string } | null = null;

async function yahooSession(): Promise<{ cookie: string; crumb: string } | null> {
  if (session) return session;
  try {
    const res = await fetch('https://fc.yahoo.com', { headers: UA, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    if (!cookie) return null;
    const crumbRes = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', {
      headers: { ...UA, cookie },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const crumb = crumbRes.ok ? (await crumbRes.text()).trim() : '';
    if (!crumb || crumb.includes('<')) return null;
    session = { cookie, crumb };
    return session;
  } catch {
    return null;
  }
}

/** One symbol's profile; undefined when Yahoo couldn't be asked (try again later), null when it has none. */
async function fetchProfile(symbol: string): Promise<SymbolProfile | null | undefined> {
  const s = await yahooSession();
  if (!s) return undefined;
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=assetProfile,quoteType,topHoldings&crumb=${encodeURIComponent(s.crumb)}`,
      { headers: { ...UA, cookie: s.cookie }, signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    // an expired session: start a new one next time
    if (res.status === 401 || res.status === 403) {
      session = null;
      return undefined;
    }
    if (res.status === 404) return null;
    if (!res.ok) return undefined;
    return parseProfile(await res.json());
  } catch {
    return undefined;
  }
}

/** symbol → profile, for those Yahoo had one for */
export function listProfiles(): Record<string, SymbolProfile> {
  const out: Record<string, SymbolProfile> = {};
  for (const r of db.prepare('SELECT symbol, profile FROM symbol_profiles WHERE profile IS NOT NULL').all() as Row[])
    out[String(r.symbol)] = JSON.parse(String(r.profile)) as SymbolProfile;
  return out;
}

const due = (symbols: string[], now: number) => {
  const stored = new Map(
    (db.prepare('SELECT symbol, profile, fetched_at FROM symbol_profiles').all() as Row[]).map((r) => [
      String(r.symbol),
      { has: r.profile !== null, at: Date.parse(String(r.fetched_at)) },
    ]),
  );
  return symbols.filter((s) => {
    const r = stored.get(s);
    return !r || now - r.at > (r.has ? FRESH_MS : RETRY_MS);
  });
};

async function refreshProfiles(symbols: string[]) {
  for (const symbol of due([...new Set(symbols)], Date.now())) {
    const p = await fetchProfile(symbol);
    if (p === undefined) continue;
    db.prepare(
      'INSERT INTO symbol_profiles (symbol, profile, fetched_at) VALUES (?, ?, ?) ON CONFLICT(symbol) DO UPDATE SET profile = excluded.profile, fetched_at = excluded.fetched_at',
    ).run(symbol, p ? JSON.stringify(p) : null, new Date().toISOString());
  }
}

let running: Promise<void> | null = null;
/** Asks Yahoo for the profiles that are missing or old, in the background, one run at a time. */
export function profilesInBackground(symbols: string[]) {
  if (running || !due([...new Set(symbols)], Date.now()).length) return;
  running = refreshProfiles(symbols).finally(() => {
    running = null;
  });
}
