import type { Category, TransactionKind } from '../../../shared/types';
import { categoryStyle } from '@/lib/categoryStyle';

interface CategoryIconProps {
  categoryId: string | null;
  kind: TransactionKind;
  categories: Category[];
  size?: number;
}

/** Rounded square with the category's icon on a tinted background (Wallet style). */
export function CategoryIcon({ categoryId, kind, categories, size = 34 }: CategoryIconProps) {
  const { color, icon: Icon } = categoryStyle(categoryId, categories, kind);
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), background: `${color}33`, color }}
    >
      <Icon size={Math.round(size * 0.5)} strokeWidth={2} />
    </span>
  );
}
