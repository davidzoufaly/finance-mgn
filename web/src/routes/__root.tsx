import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, Outlet, retainSearchParams } from '@tanstack/react-router';
import { Suspense } from 'react';
import { Nav } from '@/components/shell/Nav';
import { OmahaSkyline } from '@/components/shell/OmahaSkyline';
import { ErrorBox } from '../components/widgets';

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

function RootLayout() {
  return (
    <div className="min-h-dvh">
      <Nav />
      <main className="mx-auto max-w-[1320px] px-4 pb-10 pt-2">
        <Suspense fallback={<p className="text-muted-foreground">Načítám…</p>}>
          <Outlet />
        </Suspense>
      </main>
      {/* at the foot of every page: a faint Omaha skyline, for Warren */}
      <OmahaSkyline />
    </div>
  );
}
