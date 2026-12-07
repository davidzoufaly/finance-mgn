import { Link } from '@tanstack/react-router';
import { Suspense } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useFinance } from '@/lib/api';
import warren from '@/assets/warren.png';
import { useSetYear, useToday, useYear } from '@/lib/year';

const NAV = [
  { to: '/', label: 'Přehled' },
  { to: '/vydaje', label: 'Výdaje' },
  { to: '/prijmy', label: 'Příjmy' },
  { to: '/transakce', label: 'Transakce' },
  { to: '/rozpocet', label: 'Rozpočet' },
  { to: '/majetek', label: 'Majetek' },
  { to: '/portfolio', label: 'Portfolio' },
  { to: '/hypoteka', label: 'Hypotéka' },
] as const;

function YearPicker() {
  const year = useYear();
  const setYear = useSetYear();
  const now = useToday();
  const { years } = useFinance(year);
  const options = [...new Set([now.getFullYear() + 1, ...years, year])].toSorted((a, b) => b - a);
  return (
    <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
      <SelectTrigger aria-label="Rok" size="sm" className="w-24 rounded-full bg-card">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((y) => (
          <SelectItem key={y} value={String(y)}>
            {y}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Nav() {
  return (
    <header className="sticky top-0 z-20 bg-background/80 backdrop-blur">
      <div className="mx-auto grid max-w-[1320px] grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-3">
        <Link to="/" className="inline-flex items-center gap-2 justify-self-start text-sm font-semibold">
          {/* a small black-and-white bust of Warren Buffett, as the app's mark */}
          <img src={warren} alt="" className="size-7" />
          Warren
        </Link>
        <nav className="flex flex-wrap justify-center gap-1">
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              activeOptions={{ exact: n.to === '/', includeSearch: false }}
              className="rounded-full px-3.5 py-1.5 text-sm text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground data-[status=active]:bg-card data-[status=active]:text-foreground"
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="flex justify-end">
          <Suspense fallback={null}>
            <YearPicker />
          </Suspense>
        </div>
      </div>
    </header>
  );
}
