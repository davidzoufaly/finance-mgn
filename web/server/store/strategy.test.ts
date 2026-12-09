import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../db.ts';
import { makeGeneralStrategyStore, makeStrategyStore, parseStrategy, serializeStrategy } from './strategy.ts';

describe('strategy markdown', () => {
  it('reads bullets as items and keeps the header', () => {
    const doc = parseStrategy('# Title\n\nIntro text.\n\n- one\n* two\n  continued\n\n- three\n');
    expect(doc.header).toBe('# Title\n\nIntro text.\n');
    expect(doc.items).toEqual(['one', 'two continued', 'three']);
  });

  it('round-trips', () => {
    const md = '# Title\n\n- a\n- b\n';
    expect(serializeStrategy(parseStrategy(md))).toBe(md);
  });

  it('flattens line breaks and drops empty items', () => {
    expect(serializeStrategy({ header: '# T\n', items: ['a\nb', '  ', ' c '] })).toBe('# T\n\n- a b\n- c\n');
  });

  it('gives an empty file a default header', () => {
    expect(parseStrategy('').items).toEqual([]);
    expect(parseStrategy('').header).toContain('# Moje strategie');
  });
});

describe('strategy store', () => {
  it('saves items under the existing header and creates a missing file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'strategy-'));
    const path = join(dir, 'sub', 'STRATEGY.md');
    const store = makeStrategyStore(path);
    expect(store.list()).toEqual([]);
    store.save(['x']);
    expect(store.list()).toEqual(['x']);

    writeFileSync(path, '# Mine\n\nkeep me\n\n- old\n');
    store.save(['new', 'other']);
    expect(readFileSync(path, 'utf8')).toBe('# Mine\n\nkeep me\n\n- new\n- other\n');
  });
});

describe('general strategy store', () => {
  it('keeps the list in order and replaces it whole', () => {
    const store = makeGeneralStrategyStore(openDatabase(':memory:'));
    expect(store.list()).toEqual([]);
    store.save(['b', ' a\n x ', '']);
    expect(store.list()).toEqual(['b', 'a x']);
    store.save(['c']);
    expect(store.list()).toEqual(['c']);
  });
});
