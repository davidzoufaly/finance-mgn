import { describe, expect, it } from 'vitest';
import { treemap } from './treemap';

const area = (r: { w: number; h: number }) => r.w * r.h;

describe('treemap', () => {
  const items = [
    { key: 'a', value: 6 },
    { key: 'b', value: 6 },
    { key: 'c', value: 4 },
    { key: 'd', value: 3 },
    { key: 'e', value: 2 },
    { key: 'f', value: 2 },
    { key: 'g', value: 1 },
  ];
  const rects = treemap(items, 100, 56);

  it('fills the box', () => {
    expect(rects.reduce((a, r) => a + area(r), 0)).toBeCloseTo(100 * 56, 9);
  });
  it('each tile’s area is its share of the value', () => {
    const total = items.reduce((a, i) => a + i.value, 0);
    for (const r of rects) {
      const v = items.find((i) => i.key === r.key)!.value;
      expect(area(r) / (100 * 56)).toBeCloseTo(v / total, 9);
    }
  });
  it('stays inside the box', () => {
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(-1e-9);
      expect(r.y).toBeGreaterThanOrEqual(-1e-9);
      expect(r.x + r.w).toBeLessThanOrEqual(100 + 1e-9);
      expect(r.y + r.h).toBeLessThanOrEqual(56 + 1e-9);
    }
  });
  it('one item fills everything; zero and negative values are dropped', () => {
    expect(treemap([{ key: 'x', value: 5 }], 10, 4)).toEqual([{ key: 'x', x: 0, y: 0, w: 10, h: 4 }]);
    expect(treemap([{ key: 'x', value: 0 }, { key: 'y', value: -2 }], 10, 4)).toEqual([]);
  });
  it('tiles are not slivers (squarified)', () => {
    const worst = Math.max(...rects.map((r) => Math.max(r.w / r.h, r.h / r.w)));
    expect(worst).toBeLessThan(4);
  });
});
