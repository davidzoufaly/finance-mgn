import { Award, Baby, Bike, Car, Circle, CircleHelp, HandCoins, Home, KeyRound, Receipt, Shapes, TrendingUp, User, Wallet, Warehouse } from 'lucide-react';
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
  it("matches the user's real top-level expense names", () => {
    const real: Category[] = [
      { id: 'B', kind: 'expense', parentId: null, name: 'Domácnost', sort: 1 },
      { id: 'E', kind: 'expense', parentId: null, name: 'Moto', sort: 2 },
      { id: 'F', kind: 'expense', parentId: null, name: 'Garáž', sort: 3 },
      { id: 'G', kind: 'expense', parentId: null, name: 'Osobní výdaje', sort: 4 },
      { id: 'I', kind: 'expense', parentId: null, name: 'Ostatní', sort: 5 },
    ];
    expect(categoryStyle('B', real).icon).toBe(Home);
    expect(categoryStyle('E', real).icon).toBe(Bike);
    expect(categoryStyle('F', real).icon).toBe(Warehouse);
    expect(categoryStyle('G', real).icon).toBe(User);
    expect(categoryStyle('I', real).icon).toBe(Shapes);
  });
  it("matches the user's real income names (with suffixes)", () => {
    const real: Category[] = [
      { id: 'INC_2', kind: 'income', parentId: null, name: 'Bonus GD', sort: 2 },
      { id: 'INC_3', kind: 'income', parentId: null, name: 'Náhrady GD', sort: 3 },
      { id: 'INC_5', kind: 'income', parentId: null, name: 'Nájem hc', sort: 5 },
      { id: 'INC_6', kind: 'income', parentId: null, name: 'Pohledávky', sort: 6 },
    ];
    expect(categoryStyle('INC_2', real).icon).toBe(Award);
    expect(categoryStyle('INC_3', real).icon).toBe(Receipt);
    expect(categoryStyle('INC_5', real).icon).toBe(KeyRound);
    expect(categoryStyle('INC_6', real).icon).toBe(HandCoins);
  });
  it('uncategorized and unknown are grey with help icon', () => {
    expect(categoryStyle(null, cats)).toEqual({ color: '#8e8e93', icon: CircleHelp });
    expect(categoryStyle('nope', cats)).toEqual({ color: '#8e8e93', icon: CircleHelp });
  });
  it('investment kind is teal with trending icon regardless of category', () => {
    expect(categoryStyle(null, cats, 'investment')).toEqual({ color: '#64d2ff', icon: TrendingUp });
    expect(categoryStyle('A', cats, 'investment')).toEqual({ color: '#64d2ff', icon: TrendingUp });
  });
  it('matches very short names exactly ("L" → heart), without catching words that merely contain the letter', async () => {
    const { Heart } = await import('lucide-react');
    const shortNames = [
      { id: 'INC_4', kind: 'income' as const, parentId: null, name: 'L', sort: 0 },
      { id: 'I', kind: 'expense' as const, parentId: null, name: 'Ostatní', sort: 0 },
    ];
    expect(categoryStyle('INC_4', shortNames).icon).toBe(Heart);
    expect(categoryStyle('I', shortNames).icon).toBe(Shapes);
  });
});
