import type { SymbolProfile } from '../../shared/types.ts';

/**
 * What a holding is (sector) and where (region), from Yahoo's profile of it: a stock has one sector and a
 * country; a fund is split by its sector weights, and its region is read from its name.
 */

/** Yahoo's sector names (a stock's "Technology", a fund's "technology") in Czech */
const SECTOR_CZ: Record<string, string> = {
  technology: 'Technologie',
  communication_services: 'Komunikace',
  communicationservices: 'Komunikace',
  consumer_cyclical: 'Cyklická spotřeba',
  consumercyclical: 'Cyklická spotřeba',
  consumer_defensive: 'Základní spotřeba',
  consumerdefensive: 'Základní spotřeba',
  financial_services: 'Finance',
  financialservices: 'Finance',
  healthcare: 'Zdravotnictví',
  industrials: 'Průmysl',
  energy: 'Energie',
  utilities: 'Veřejné služby',
  basic_materials: 'Suroviny',
  basicmaterials: 'Suroviny',
  realestate: 'Nemovitosti',
  real_estate: 'Nemovitosti',
};
const sectorCz = (s: string) => SECTOR_CZ[s.toLowerCase().replace(/[\s&-]+/g, '')] ?? SECTOR_CZ[s.toLowerCase()] ?? s;

const UNKNOWN = 'Nezařazeno';

/** A profile from Yahoo's quoteSummary (modules assetProfile, quoteType, topHoldings), or null. */
export function parseProfile(json: unknown): SymbolProfile | null {
  const r = (json as { quoteSummary?: { result?: Record<string, unknown>[] | null } })?.quoteSummary?.result?.[0];
  if (!r) return null;
  const qt = (r.quoteType ?? {}) as { quoteType?: string; longName?: string; shortName?: string };
  const name = qt.longName ?? qt.shortName ?? '';
  if (qt.quoteType === 'EQUITY') {
    const a = (r.assetProfile ?? {}) as { sector?: string; country?: string };
    return { name, kind: 'stock', sector: a.sector, country: a.country };
  }
  const weights = ((r.topHoldings ?? {}) as { sectorWeightings?: Record<string, { raw?: number }>[] })
    .sectorWeightings;
  const sectors: Record<string, number> = {};
  for (const w of weights ?? [])
    for (const [k, v] of Object.entries(w)) if (typeof v?.raw === 'number' && v.raw > 0) sectors[k] = v.raw;
  return Object.keys(sectors).length ? { name, kind: 'fund', sectors } : { name, kind: 'fund' };
}

/** The sectors a holding is in, with weights that add up to 1. */
export function sectorsOf(p: SymbolProfile | undefined): { label: string; weight: number }[] {
  if (!p) return [{ label: UNKNOWN, weight: 1 }];
  // by name first: Yahoo lists some gold / bitcoin ETCs as plain shares without a sector
  if (/\bgold\b|zlat/i.test(p.name)) return [{ label: 'Zlato', weight: 1 }];
  if (/bitcoin|crypto|ether/i.test(p.name)) return [{ label: 'Krypto', weight: 1 }];
  if (p.kind === 'stock') return [{ label: p.sector ? sectorCz(p.sector) : UNKNOWN, weight: 1 }];
  const entries = Object.entries(p.sectors ?? {});
  const total = entries.reduce((a, [, w]) => a + w, 0);
  if (!total) return [{ label: UNKNOWN, weight: 1 }];
  return entries.map(([k, w]) => ({ label: sectorCz(k), weight: w / total }));
}

const EUROPE = new Set([
  'Germany', 'France', 'Netherlands', 'United Kingdom', 'Ireland', 'Switzerland', 'Spain', 'Italy', 'Sweden',
  'Denmark', 'Finland', 'Norway', 'Belgium', 'Austria', 'Poland', 'Portugal', 'Luxembourg', 'Hungary', 'Slovakia',
]);
const ASIA = new Set(['Japan', 'China', 'Hong Kong', 'Taiwan', 'South Korea', 'India', 'Singapore']);

/** Where a holding is: USA, Česko, Evropa, Asie, Svět (a world fund), Ostatní, or Nezařazeno. */
export function regionOf(p: SymbolProfile | undefined): string {
  if (!p) return UNKNOWN;
  // gold and crypto belong to no country
  if (/\bgold\b|zlat|bitcoin|crypto|ether/i.test(p.name)) return 'Ostatní';
  if (p.kind === 'stock') {
    const c = p.country ?? '';
    if (c === 'United States') return 'USA';
    if (c === 'Czech Republic' || c === 'Czechia') return 'Česko';
    if (EUROPE.has(c)) return 'Evropa';
    if (ASIA.has(c)) return 'Asie';
    return c ? 'Ostatní' : UNKNOWN;
  }
  const n = p.name;
  if (/all-world|world|acwi|global/i.test(n)) return 'Svět';
  if (/s&p 500|nasdaq|\bUS\b|usa|america/i.test(n)) return 'USA';
  if (/europe|euro stoxx|eurozone|dax|ftse 100/i.test(n)) return 'Evropa';
  if (/japan|asia|china|emerging/i.test(n)) return 'Asie';
  return 'Ostatní';
}

export type ExposureBy = 'sector' | 'region';

export interface Bucket {
  label: string;
  /** Kč */
  value: number;
  /** today's change, Kč */
  dayGain: number;
  /** the holdings in it */
  symbols: string[];
}

/** The positions' value per sector or region (a fund split by its sectors), biggest first. */
export function exposure(
  positions: readonly { symbol: string; value?: number; dayGain?: number }[],
  profiles: Record<string, SymbolProfile>,
  by: ExposureBy,
): Bucket[] {
  const buckets = new Map<string, Bucket>();
  for (const p of positions) {
    const value = p.value ?? 0;
    if (value <= 0) continue;
    const profile = profiles[p.symbol];
    const parts = by === 'sector' ? sectorsOf(profile) : [{ label: regionOf(profile), weight: 1 }];
    for (const { label, weight } of parts) {
      const b = buckets.get(label) ?? { label, value: 0, dayGain: 0, symbols: [] };
      b.value += value * weight;
      b.dayGain += (p.dayGain ?? 0) * weight;
      if (!b.symbols.includes(p.symbol)) b.symbols.push(p.symbol);
      buckets.set(label, b);
    }
  }
  return [...buckets.values()].toSorted((a, b) => b.value - a.value);
}
