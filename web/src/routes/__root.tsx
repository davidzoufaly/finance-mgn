import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, Link, Outlet, retainSearchParams } from '@tanstack/react-router';
import { Suspense } from 'react';
import { ErrorBox } from '../components/ui';
import { useFinance } from '../lib/api';
import { useSetYear, useToday, useYear } from '../lib/year';

interface RootSearch {
  year?: number;
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  validateSearch: (s: Record<string, unknown>): RootSearch => {
    const y = Number(s.year);
    return Number.isInteger(y) && y > 2000 && y < 2100 ? { year: y } : {};
  },
  search: { middlewares: [retainSearchParams(['year'])] },
  component: RootLayout,
  errorComponent: ({ error }) => <ErrorBox error={error} />,
});

const NAV = [
  { to: '/', label: 'Přehled' },
  { to: '/vydaje', label: 'Výdaje' },
  { to: '/prijmy', label: 'Příjmy' },
  { to: '/transakce', label: 'Transakce' },
  { to: '/rozpocet', label: 'Rozpočet' },
  { to: '/majetek', label: 'Majetek' },
] as const;

function YearPicker() {
  const year = useYear();
  const setYear = useSetYear();
  const now = useToday();
  const { years } = useFinance(year);
  const options = [...new Set([now.getFullYear() + 1, ...years, year])].toSorted((a, b) => b - a);
  return (
    <select
      aria-label="Rok"
      className="field"
      value={year}
      onChange={(e) => setYear(Number(e.target.value))}
    >
      {options.map((y) => (
        <option key={y} value={y}>
          {y}
        </option>
      ))}
    </select>
  );
}

function RootLayout() {
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-rule bg-paper">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1">
          <Link to="/" className="text-sm font-bold">
            My Finance
          </Link>
          <nav className="flex flex-1 flex-wrap">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                activeOptions={{ exact: n.to === '/', includeSearch: false }}
                className="border-b-2 border-transparent px-2 py-1 text-xs text-ink-3 transition-colors hover:text-ink data-[status=active]:border-c1 data-[status=active]:text-ink"
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <Suspense fallback={null}>
            <YearPicker />
          </Suspense>
        </div>
      </header>
      <main className="px-3 py-3">
        <Suspense fallback={<p className="text-ink-3">Načítám…</p>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
