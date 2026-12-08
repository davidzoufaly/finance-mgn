import { Link } from '@tanstack/react-router';
import { Menu, X } from 'lucide-react';
import { Suspense, useEffect, useState } from 'react';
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

function NavLinks({ vertical = false, onNavigate }: { vertical?: boolean; onNavigate?: () => void }) {
  return NAV.map((n) => (
    <Link
      key={n.to}
      to={n.to}
      activeOptions={{ exact: n.to === '/', includeSearch: false }}
      onClick={onNavigate}
      className={
        vertical
          ? 'rounded-xl px-4 py-3 text-base text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground data-[status=active]:bg-card data-[status=active]:text-foreground'
          : 'rounded-full px-3.5 py-1.5 text-sm text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground data-[status=active]:bg-card data-[status=active]:text-foreground'
      }
    >
      {n.label}
    </Link>
  ));
}

export function Nav() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <>
      {/* tap outside the list to close it; outside the header, whose blur would trap a fixed child */}
      {open && (
        <div
          aria-hidden
          className="fixed inset-0 z-[19] bg-black/60 lg:hidden"
          onClick={() => setOpen(false)}
        />
      )}
      <header className="sticky top-0 z-20 bg-background/80 backdrop-blur">
        {/* desktop: logo, links, year in one row; phone: logo, year and a burger that opens the links as a list */}
        <div className="mx-auto flex max-w-[1320px] items-center gap-3 px-4 py-2 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:py-3">
          <Link to="/" className="inline-flex items-center gap-2 justify-self-start text-sm font-semibold">
            {/* a small black-and-white bust of Warren Buffett, as the app's mark */}
            <img src={warren} alt="" className="size-7" />
            Warren
          </Link>
          <nav aria-label="Hlavní menu" className="hidden flex-wrap justify-center gap-1 lg:flex">
            <NavLinks />
          </nav>
          <div className="ml-auto flex items-center justify-end gap-1 lg:ml-0">
            <Suspense fallback={null}>
              <YearPicker />
            </Suspense>
            <button
              type="button"
              aria-label={open ? 'Zavřít menu' : 'Otevřít menu'}
              aria-expanded={open}
              aria-controls="mobile-menu"
              onClick={() => setOpen((o) => !o)}
              className="-mr-2 inline-flex size-11 items-center justify-center rounded-full text-foreground outline-none focus-visible:ring-2 focus-visible:ring-blue lg:hidden"
            >
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>
        {open && (
          <nav
            id="mobile-menu"
            aria-label="Hlavní menu"
            className="absolute inset-x-0 top-full z-20 flex flex-col gap-0.5 border-b border-separator bg-background px-3 pt-1 pb-3 lg:hidden"
          >
            <NavLinks vertical onNavigate={() => setOpen(false)} />
          </nav>
        )}
      </header>
    </>
  );
}
