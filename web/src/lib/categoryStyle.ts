import {
  Award, Baby, Bike, Car, Circle, CircleHelp, Gift, GraduationCap, HandCoins, Heart, HeartPulse, Home,
  KeyRound, PartyPopper, PiggyBank, Plane, Receipt, Shapes, Shirt, ShoppingCart, Trees, TrendingUp,
  User, Wallet, Warehouse,
  type LucideIcon,
} from 'lucide-react';
import type { Category, TransactionKind } from '../../shared/types';

export const PALETTE = [
  '#ff9f0a', '#30d158', '#0a84ff', '#bf5af2', '#64d2ff',
  '#ff375f', '#ffd60a', '#5e5ce6', '#ac8e68', '#66d4cf',
] as const;

const KEYWORDS: [string[], LucideIcon][] = [
  [['bydlen', 'domacnost'], Home],
  [['jidlo', 'potravin'], ShoppingCart],
  [['doprava', 'auto'], Car],
  [['zabava'], PartyPopper],
  [['zdravi'], HeartPulse],
  [['obleceni'], Shirt],
  [['deti'], Baby],
  [['dovolen', 'cest'], Plane],
  [['vzdelani'], GraduationCap],
  [['darky'], Gift],
  [['mzda', 'vyplata'], Wallet],
  [['moto'], Bike],
  [['garaz'], Warehouse],
  [['osobni'], User],
  [['pozemek'], Trees],
  [['ostatni'], Shapes],
  [['bonus'], Award],
  [['nahrad'], Receipt],
  [['najem'], KeyRound],
  [['pohledav'], HandCoins],
  [['dividend'], PiggyBank],
];

/** Whole-name matches for short names a "contains" keyword can't target safely (e.g. "L"). */
const EXACT: Record<string, LucideIcon> = {
  l: Heart,
};

const normalize = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function categoryStyle(
  categoryId: string | null,
  categories: Category[],
  kind?: TransactionKind,
): { color: string; icon: LucideIcon } {
  if (kind === 'investment') return { color: '#64d2ff', icon: TrendingUp };
  const cat = categoryId ? categories.find((c) => c.id === categoryId) : undefined;
  if (!cat) return { color: '#8e8e93', icon: CircleHelp };
  const top = cat.parentId ? (categories.find((c) => c.id === cat.parentId) ?? cat) : cat;
  const parents = categories
    .filter((c) => c.kind === top.kind && c.parentId === null)
    .toSorted((a, b) => a.sort - b.sort || a.id.localeCompare(b.id));
  const idx = Math.max(0, parents.findIndex((c) => c.id === top.id));
  const name = normalize(top.name);
  const icon = EXACT[name.trim()] ?? KEYWORDS.find(([keys]) => keys.some((k) => name.includes(k)))?.[1] ?? Circle;
  return { color: PALETTE[idx % PALETTE.length] ?? PALETTE[0], icon };
}
