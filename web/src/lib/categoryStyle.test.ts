import { Baby, Car, Circle, CircleHelp, Home, TrendingUp, Wallet } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import type { Category } from '../../shared/types';
import { PALETTE, categoryStyle } from './categoryStyle';

const cats: Category[] = [
  { id: 'A', kind: 'expense', parentId: null, name: 'Bydlení', sort: 1 },
  { id: 'A1', kind: 'expense', parentId: 'A', name: 'Nájem', sort: 1 },
  { id: 'B', kind: 'expense', parentId: null, name: 'Doprava', sort: 2 },
  { id: 'C', kind: 'expense', parentId: null, name: 'Děti', sort: 3 },
  { id: 'Z', kind: 'expense', parentId: null, name: 'Různé', sort: 4 },
  { id: 'INC_1', kind: 'income', parentId: null, name: 'Mzda', sort: 1 },
];

describe('categoryStyle', () => {
  it('colours by top-level parent order within kind', () => {
    expect(categoryStyle('A', cats).color).toBe(PALETTE[0]);
    expect(categoryStyle('B', cats).color).toBe(PALETTE[1]);
    expect(categoryStyle('INC_1', cats).color).toBe(PALETTE[0]);
  });
  it('colour is stable for the same category', () => {
    expect(categoryStyle('B', cats)).toEqual(categoryStyle('B', cats));
  });
  it("child gets its parent's colour and icon", () => {
    expect(categoryStyle('A1', cats)).toEqual(categoryStyle('A', cats));
  });
  it('wraps around the palette', () => {
    const many: Category[] = Array.from({ length: 12 }, (_, i) => ({
      id: `X${i}`, kind: 'expense', parentId: null, name: 'x', sort: i,
    }));
    expect(categoryStyle('X10', many).color).toBe(PALETTE[0]);
  });
  it('matches icons by diacritic-insensitive keyword', () => {
    expect(categoryStyle('A', cats).icon).toBe(Home);
    expect(categoryStyle('B', cats).icon).toBe(Car);
    expect(categoryStyle('C', cats).icon).toBe(Baby);
    expect(categoryStyle('INC_1', cats).icon).toBe(Wallet);
    expect(categoryStyle('Z', cats).icon).toBe(Circle);
  });
  it('uncategorized and unknown are grey with help icon', () => {
    expect(categoryStyle(null, cats)).toEqual({ color: '#8e8e93', icon: CircleHelp });
    expect(categoryStyle('nope', cats)).toEqual({ color: '#8e8e93', icon: CircleHelp });
  });
  it('investment kind is teal with trending icon regardless of category', () => {
    expect(categoryStyle(null, cats, 'investment')).toEqual({ color: '#64d2ff', icon: TrendingUp });
    expect(categoryStyle('A', cats, 'investment')).toEqual({ color: '#64d2ff', icon: TrendingUp });
  });
});
