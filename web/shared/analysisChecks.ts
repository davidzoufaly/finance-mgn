import type { Analysis, AnalysisBlock } from './analysis.ts';

/**
 * The rules a report must keep beyond its schema (the /stock-analysis skill's RULES.md and BUFFETT.md part 5).
 * `npm run check:analysis` prints these and refuses the file while there are any.
 */

type Of<T extends AnalysisBlock['type']> = Extract<AnalysisBlock, { type: T }>;

/** zone boundaries as factors of the base value, cheapest first (valuation.py ZONES) */
const ZONE_FACTORS = [0.7, 0.8, 0.9, 1.1];
const NO_BUY = new Set(['Nekupovat', 'Příliš těžké']);
/** prices are rounded to cents in the file: allow half a percent */
const near = (a: number, b: number, tol = 0.005) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b), 1);

const blocks = <T extends AnalysisBlock['type']>(a: Analysis, type: T): Of<T>[] =>
  a.sections.flatMap((s) => s.blocks.filter((b): b is Of<T> => b.type === type));

export function analysisProblems(a: Analysis): string[] {
  const out: string[] = [];
  const say = (s: string) => out.push(s);

  if (!/^[A-Z]{3}$/.test(a.currency)) say(`currency "${a.currency}" musí být ISO kód (USD, EUR, CZK…)`);
  if (a.price <= 0) say('price musí být kladná');
  if (a.expires < a.date) say(`expires ${a.expires} je před datem reportu ${a.date}`);
  if (a.score < 0 || a.score > 10) say(`score ${a.score} musí být 0–10`);

  const { low, base, high } = a.intrinsic;
  if (!(low <= base && base <= high)) say(`intrinsic musí být low ≤ base ≤ high (${low} / ${base} / ${high})`);

  // buy price and ceiling against the verdict
  if (NO_BUY.has(a.verdict)) {
    if (a.buyPrice !== null) say(`verdikt „${a.verdict}“ nemá nákupní cenu: buyPrice má být null`);
  } else {
    if (a.buyPrice === null) say(`verdikt „${a.verdict}“ potřebuje buyPrice`);
    if (a.entryCeiling === null) say(`verdikt „${a.verdict}“ potřebuje entryCeiling`);
  }
  if (a.entryCeiling !== null && a.entryCeiling > base * 1.0001)
    say(`entryCeiling ${a.entryCeiling} je nad základní hodnotou ${base}`);
  if (a.buyPrice !== null && a.entryCeiling !== null && a.buyPrice > a.entryCeiling * 1.0001)
    say(`buyPrice ${a.buyPrice} je nad stropem vstupu ${a.entryCeiling}`);
  if (a.verdict === 'Kupovat' && a.entryCeiling !== null && a.price > a.entryCeiling)
    say(`„Kupovat“ jen při ceně pod stropem: cena ${a.price} > strop ${a.entryCeiling} (pak „Kandidát na nákup“)`);
  if (a.verdict === 'Kandidát na nákup' && a.entryCeiling !== null && a.price <= a.entryCeiling)
    say(`„Kandidát na nákup“ je pro cenu nad stropem; cena ${a.price} je pod stropem ${a.entryCeiling} (pak „Kupovat“)`);

  // zones: exactly one block, five contiguous zones from the base value, today's price and the ceiling
  const zones = blocks(a, 'zones');
  if (zones.length !== 1) say(`má být právě jeden blok zones (je ${zones.length})`);
  for (const z of zones) {
    if (!near(z.price, a.price)) say(`zones.price ${z.price} ≠ price ${a.price}`);
    if (a.entryCeiling !== null && !near(z.ceiling, a.entryCeiling))
      say(`zones.ceiling ${z.ceiling} ≠ entryCeiling ${a.entryCeiling}`);
    if (z.zones.length !== 5) say(`zones má mít 5 zón (má ${z.zones.length})`);
    else {
      const want = ZONE_FACTORS.map((f) => f * base);
      if (z.zones[0]!.from !== null || z.zones[4]!.to !== null) say('první zóna má from: null a poslední to: null');
      for (let i = 0; i < 4; i++) {
        const top = z.zones[i]!.to;
        const next = z.zones[i + 1]!.from;
        if (top === null || next === null || !near(top, next)) say(`zóny ${i + 1} a ${i + 2} na sebe nenavazují`);
        else if (!near(top, want[i]!))
          say(`hranice zón ${i + 1}/${i + 2} má být ${want[i]!.toFixed(2)} (${ZONE_FACTORS[i]} × základ ${base}), je ${top}`);
      }
    }
  }

  // calculator: one, three presets, the first one picked
  const calcs = blocks(a, 'calculator');
  if (calcs.length !== 1) say(`má být právě jeden kalkulátor (je ${calcs.length})`);
  for (const c of calcs) {
    if (c.presets.length !== 3) say(`kalkulátor má mít 3 scénáře (má ${c.presets.length})`);
    if (c.initial !== undefined && !c.presets.some((p) => p.name === c.initial))
      say(`kalkulátor: initial „${c.initial}“ není mezi scénáři`);
    if (c.years <= 0 || (c.hold !== undefined && c.hold <= 0)) say('kalkulátor: years a hold musí být kladné');
    if (c.eps <= 0) say('kalkulátor: eps musí být kladné');
    if (!near(c.price, a.price)) say(`kalkulátor: price ${c.price} ≠ price ${a.price}`);
  }

  // scores: the total is the formula, and the header's score is the total
  for (const s of blocks(a, 'scores')) {
    const vals = s.items.map((i) => (i.inverted ? 10 - i.value : i.value));
    const total = Math.round((vals.reduce((x, y) => x + y, 0) / Math.max(vals.length, 1)) * 10) / 10;
    if (Math.abs(total - s.total) > 0.05) say(`scores.total ${s.total} ≠ průměr ${total} (riziko jako 10 − riziko)`);
    if (Math.abs(a.score - s.total) > 0.05) say(`score ${a.score} ≠ scores.total ${s.total}`);
    if (s.items.some((i) => i.value < 0 || i.value > 10)) say('scores: hodnoty musí být 0–10');
  }
  return out;
}
