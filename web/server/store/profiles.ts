import type { DatabaseSync } from 'node:sqlite';
import type { SymbolProfile } from '../../shared/types.ts';

type Row = Record<string, unknown>;

/** A profile is asked for again after 30 days, a missing one after a day. */
const FRESH_MS = 30 * 86_400_000;
const RETRY_MS = 86_400_000;

/** Yahoo profiles of the holdings (sector, country, a fund's weights). Sync, like node:sqlite. */
export function makeProfilesStore(db: DatabaseSync) {
  /** symbol → profile, for those Yahoo had one for */
  const list = (): Record<string, SymbolProfile> => {
    const out: Record<string, SymbolProfile> = {};
    for (const r of db
      .prepare('SELECT symbol, profile FROM symbol_profiles WHERE profile IS NOT NULL')
      .all() as Row[])
      out[String(r.symbol)] = JSON.parse(String(r.profile)) as SymbolProfile;
    return out;
  };

  /** The symbols whose profile is missing or old. */
  const due = (symbols: string[], now = Date.now()) => {
    const stored = new Map(
      (db.prepare('SELECT symbol, profile, fetched_at FROM symbol_profiles').all() as Row[]).map((r) => [
        String(r.symbol),
        { has: r.profile !== null, at: Date.parse(String(r.fetched_at)) },
      ]),
    );
    return [...new Set(symbols)].filter((s) => {
      const r = stored.get(s);
      return !r || now - r.at > (r.has ? FRESH_MS : RETRY_MS);
    });
  };

  /** null = Yahoo has no profile for it */
  const save = (symbol: string, profile: SymbolProfile | null) =>
    db
      .prepare(
        'INSERT INTO symbol_profiles (symbol, profile, fetched_at) VALUES (?, ?, ?) ON CONFLICT(symbol) DO UPDATE SET profile = excluded.profile, fetched_at = excluded.fetched_at',
      )
      .run(symbol, profile ? JSON.stringify(profile) : null, new Date().toISOString());

  return { list, due, save };
}

export type ProfilesStore = ReturnType<typeof makeProfilesStore>;
