import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Analysis, decodeAnalysis, decodeAnalysisStrict } from './analysis.ts';
import { analysisProblems } from './analysisChecks.ts';

const example = decodeAnalysis(
  JSON.parse(readFileSync(new URL('./analysis.example.json', import.meta.url), 'utf8')),
) as Analysis;
const clone = (): Analysis => structuredClone(example) as Analysis;
type Mut = { -readonly [K in keyof Analysis]: Analysis[K] };
const with_ = (f: (a: Mut) => void) => {
  const a = clone() as Mut;
  f(a);
  return analysisProblems(a as Analysis);
};

describe('analysisProblems', () => {
  it('passes the example', () => expect(analysisProblems(example)).toEqual([]));

  it('catches a buy verdict above the ceiling and a buy price over it', () => {
    const p = with_((a) => {
      a.verdict = 'Kupovat';
      a.entryCeiling = 90;
      a.buyPrice = 500;
    });
    expect(p.join('\n')).toMatch(/buyPrice 500 je nad stropem/);
    expect(p.join('\n')).toMatch(/„Kupovat“ jen při ceně pod stropem/);
  });

  it('wants no buy price on Nekupovat', () => {
    expect(with_((a) => void (a.verdict = 'Nekupovat')).join()).toMatch(/buyPrice má být null/);
  });

  it('catches missing sections, intrinsic out of order, score and expiry', () => {
    const p = with_((a) => {
      a.sections = [];
      a.intrinsic = { low: 500, base: 1, high: 2 };
      a.score = 99;
      a.expires = '2000-01-01';
    }).join('\n');
    expect(p).toMatch(/právě jeden blok zones/);
    expect(p).toMatch(/právě jeden kalkulátor/);
    expect(p).toMatch(/low ≤ base ≤ high/);
    expect(p).toMatch(/score 99/);
    expect(p).toMatch(/expires/);
  });

  it('refuses unknown keys in strict mode', () => {
    const raw = JSON.parse(readFileSync(new URL('./analysis.example.json', import.meta.url), 'utf8'));
    raw.foo = 1;
    expect(() => decodeAnalysisStrict(raw)).toThrow();
  });
});
