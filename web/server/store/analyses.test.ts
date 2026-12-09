import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeAnalysesStore } from './analyses.ts';

const example = JSON.parse(readFileSync(new URL('../../shared/analysis.example.json', import.meta.url), 'utf8'));

let dir: string;
const put = (symbol: string, date: string, body: unknown) => {
  mkdirSync(join(dir, symbol), { recursive: true });
  writeFileSync(join(dir, symbol, `${date}.json`), typeof body === 'string' ? body : JSON.stringify(body));
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'analyses-'));
});

describe('analyses store', () => {
  it('lists nothing when the folder is missing', () => {
    expect(makeAnalysesStore(join(dir, 'nope')).list()).toEqual([]);
  });

  it('the example file fits the schema', () => {
    put('EXMPL', '2026-12-09', example);
    const { analysis, dates } = makeAnalysesStore(dir).get('exmpl');
    expect(analysis.verdict).toBe('Kandidát na nákup');
    expect(dates).toEqual(['2026-12-09']);
  });

  it('lists the latest run of each symbol, with every date', () => {
    put('EXMPL', '2026-11-01', { ...example, date: '2026-11-01', verdict: 'Nekupovat' });
    put('EXMPL', '2026-12-09', example);
    put('ABC', '2026-10-01', { ...example, symbol: 'ABC', date: '2026-10-01' });
    const list = makeAnalysesStore(dir).list();
    expect(list.map((a) => [a.symbol, a.date, a.verdict])).toEqual([
      ['EXMPL', '2026-12-09', 'Kandidát na nákup'],
      ['ABC', '2026-10-01', 'Kandidát na nákup'],
    ]);
    expect(list[0]?.dates).toEqual(['2026-12-09', '2026-11-01']);
  });

  it('skips a broken latest run in the list and refuses to open it', () => {
    put('EXMPL', '2026-11-01', { ...example, date: '2026-11-01' });
    put('EXMPL', '2026-12-09', { ...example, verdict: 'Asi jo' });
    const store = makeAnalysesStore(dir);
    expect(store.list()[0]?.date).toBe('2026-11-01');
    expect(() => store.get('EXMPL')).toThrow(/poškozená/);
    expect(store.get('EXMPL', '2026-11-01').analysis.date).toBe('2026-11-01');
  });

  it('refuses an unknown symbol or date', () => {
    put('EXMPL', '2026-12-09', example);
    const store = makeAnalysesStore(dir);
    expect(() => store.get('NOPE')).toThrow(/nenalezena/);
    expect(() => store.get('EXMPL', '2020-01-01')).toThrow(/nenalezena/);
    expect(() => store.get('../etc')).toThrow(/nenalezena/);
  });
});
