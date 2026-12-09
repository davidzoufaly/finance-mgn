import { Schema } from 'effect';

/**
 * A stock analysis from the /stock-analysis skill: one JSON file per run, `data/analyses/<SYMBOL>/<date>.json`.
 * The skill writes it, the app shows it at /analyza/<SYMBOL>. The report is a list of sections, each a
 * list of typed blocks the page draws with the app's own tiles, tables and charts. Text fields take a
 * small markdown subset: paragraphs, `- ` lists, **bold**, *italic*, [links](https://…).
 */

/** good = green, bad = red, warn = orange, neutral = plain */
const Tone = Schema.Literals(['good', 'bad', 'warn', 'neutral']);
export type AnalysisTone = typeof Tone.Type;

const Num = Schema.Finite;
const Text = Schema.String;
/** the source line under a block */
const source = { source: Schema.optional(Text) };

const Tiles = Schema.Struct({
  type: Schema.Literal('tiles'),
  title: Schema.optional(Text),
  items: Schema.Array(
    Schema.Struct({ label: Text, value: Text, sub: Schema.optional(Text), tone: Schema.optional(Tone) }),
  ),
  ...source,
});

const Table = Schema.Struct({
  type: Schema.Literal('table'),
  title: Schema.optional(Text),
  columns: Schema.Array(Text),
  /** cells as shown (markdown allowed); ✅ ⚠️ ❌ are fine */
  rows: Schema.Array(Schema.Array(Text)),
  /** columns aligned right (numbers), by index */
  numeric: Schema.optional(Schema.Array(Schema.Int)),
  ...source,
});

const Prose = Schema.Struct({ type: Schema.Literal('text'), text: Text, ...source });

/** A one-paragraph box: the verdict banner, the market light, a warning. */
const Callout = Schema.Struct({
  type: Schema.Literal('callout'),
  tone: Tone,
  title: Schema.optional(Text),
  text: Text,
  ...source,
});

const Cards = Schema.Struct({
  type: Schema.Literal('cards'),
  title: Schema.optional(Text),
  items: Schema.Array(Schema.Struct({ title: Text, text: Text, tone: Tone, source: Schema.optional(Text) })),
  ...source,
});

/** Bars, one value per label (quarterly revenue); `forecast` bars are drawn faint and starred. */
const BarChart = Schema.Struct({
  type: Schema.Literal('bars'),
  title: Text,
  /** the unit after each value, e.g. "mld. $" or "%" */
  unit: Text,
  points: Schema.Array(Schema.Struct({ label: Text, value: Num, forecast: Schema.optional(Schema.Boolean) })),
  ...source,
});

const LineChart = Schema.Struct({
  type: Schema.Literal('line'),
  title: Text,
  unit: Text,
  points: Schema.Array(Schema.Struct({ label: Text, value: Num })),
  ...source,
});

/** Price line with support (green) and resistance (red) bands and the 200-day average. */
const PriceChart = Schema.Struct({
  type: Schema.Literal('price'),
  title: Text,
  /** closes, oldest first */
  points: Schema.Array(Schema.Struct({ date: Text, close: Num })),
  bands: Schema.Array(
    Schema.Struct({ kind: Schema.Literals(['support', 'resistance']), from: Num, to: Num, label: Text }),
  ),
  ma200: Schema.optional(Num),
  ...source,
});

/** The five valuation zones, cheapest first; today's price and the entry ceiling marked on them. */
const Zones = Schema.Struct({
  type: Schema.Literal('zones'),
  price: Num,
  ceiling: Num,
  zones: Schema.Array(
    Schema.Struct({
      name: Text,
      /** null: open-ended (below the first, above the last) */
      from: Schema.NullOr(Num),
      to: Schema.NullOr(Num),
      text: Text,
      support: Schema.optional(Text),
    }),
  ),
  ...source,
});

/** Scores out of 10 as bars; `inverted`: higher is worse (risk). */
const Scores = Schema.Struct({
  type: Schema.Literal('scores'),
  items: Schema.Array(Schema.Struct({ label: Text, value: Num, inverted: Schema.optional(Schema.Boolean) })),
  total: Num,
  ...source,
});

/**
 * The expected-return calculator. Its maths is the skill's `valuation.py scenarios`: EPS grows `growth` %
 * a year for `years`, times the exit P/E; the presets must reproduce the script's rows.
 */
const Calculator = Schema.Struct({
  type: Schema.Literal('calculator'),
  price: Num,
  eps: Num,
  /** fiscal years of EPS growth */
  years: Num,
  /** years from the report date to the target year's end (valuation.py --hold); `years` when left out */
  hold: Schema.optional(Num),
  /** dividend yield in % at `price`; the page keeps the dividend per share fixed, so at another price it moves */
  divYield: Num,
  /** the preset picked first (its name) */
  initial: Schema.optional(Text),
  presets: Schema.Array(Schema.Struct({ name: Text, growth: Num, pe: Num, story: Text })),
  ...source,
});

export const AnalysisBlock = Schema.Union([
  Tiles,
  Table,
  Prose,
  Callout,
  Cards,
  BarChart,
  LineChart,
  PriceChart,
  Zones,
  Scores,
  Calculator,
]);
export type AnalysisBlock = typeof AnalysisBlock.Type;

export const VERDICTS = ['Kupovat', 'Kandidát na nákup', 'Watchlist / malá pozice', 'Příliš těžké', 'Nekupovat'] as const;
export type Verdict = (typeof VERDICTS)[number];

const isoDate = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));

export const Analysis = Schema.Struct({
  version: Schema.Literal(1),
  /** as on Yahoo (the watchlist's symbol), upper case */
  symbol: Schema.String.check(Schema.isPattern(/^[A-Z0-9.^=-]{1,20}$/)),
  company: Text,
  /** the "as of" date of the data */
  date: isoDate,
  currency: Text,
  verdict: Schema.Literals(VERDICTS),
  /** the verdict in two sentences (the watchlist's hint and the page's top) */
  summary: Text,
  price: Num,
  /** preferred buy price; null when the verdict is not to buy */
  buyPrice: Schema.NullOr(Num),
  entryCeiling: Schema.NullOr(Num),
  intrinsic: Schema.Struct({ low: Num, base: Num, high: Num }),
  /** Celkové skóre /10 */
  score: Num,
  /** the entry plan runs out on this date (next earnings) */
  expires: isoDate,
  /**
   * The decision in four short answers, shown right under the verdict: what to do today, when to buy (the
   * trigger), how much (tier and amount), and the plan runs until `expires`.
   */
  plan: Schema.Struct({ now: Text, when: Text, size: Text }),
  sections: Schema.Array(
    Schema.Struct({
      id: Text,
      title: Text,
      /** the section's conclusion in one sentence, shown under its title */
      finding: Schema.optional(Text),
      blocks: Schema.Array(AnalysisBlock),
    }),
  ),
  sources: Schema.optional(Schema.Array(Schema.Struct({ label: Text, url: Text }))),
});
export type Analysis = typeof Analysis.Type;

/** Throws with the schema's message when the file does not fit. */
export const decodeAnalysis = Schema.decodeUnknownSync(Analysis);
/** Like decodeAnalysis, but an unknown key (a typo such as `forcast`) is an error, not silently dropped. */
export const decodeAnalysisStrict = Schema.decodeUnknownSync(Analysis, { onExcessProperty: 'error' });

/** What the watchlist needs of an analysis: the latest one per symbol. */
export interface AnalysisSummary {
  symbol: string;
  company: string;
  date: string;
  verdict: Verdict;
  summary: string;
  buyPrice: number | null;
  entryCeiling: number | null;
  currency: string;
  /** every run's date, newest first */
  dates: string[];
}
