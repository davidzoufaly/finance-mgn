import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { RefreshCw, Upload } from 'lucide-react';
import { useRef } from 'react';
import { PageHeader } from '@/components/shell/PageHeader';
import { InlineField } from '@/components/tx/InlineField';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Overview, type Range } from '../components/portfolio/Overview';
import { TradesTab } from '../components/portfolio/TradesTab';
import { Empty } from '../components/widgets';
import { useImportPortfolio, usePortfolio, useRefreshPrices, useSavePortfolioSettings } from '../lib/api';
import { mortgageAsOf } from '../lib/mortgage';
import { isoLocal } from '../lib/portfolio';
import { useToday, useYear } from '../lib/year';

export interface PortfolioSearch {
  view?: 'prehled' | 'obchody';
  range?: '1r' | '3r' | '5r' | 'vse';
}

export const Route = createFileRoute('/portfolio')({
  validateSearch: (s: Record<string, unknown>): PortfolioSearch => ({
    view: s.view === 'obchody' || s.view === 'prehled' ? s.view : undefined,
    range:
      s.range === '1r' || s.range === '3r' || s.range === '5r' || s.range === 'vse' ? s.range : undefined,
  }),
  component: PortfolioPage,
});

/** "Importovat obchody": opens the file picker and uploads a Fio e-Broker export or a Yahoo portfolio CSV. */
function ImportButton({ variant = 'default' }: { variant?: 'default' | 'ghost' }) {
  const input = useRef<HTMLInputElement>(null);
  const imp = useImportPortfolio();
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) imp.mutate(f);
          e.target.value = '';
        }}
      />
      <Button size="sm" variant={variant} disabled={imp.isPending} onClick={() => input.current?.click()}>
        <Upload /> {imp.isPending ? 'Importuji…' : 'Importovat obchody'}
      </Button>
    </>
  );
}

/** The symbols the import leaves out (held at Trading 212), editable as a comma-separated list. */
function SkipList({ symbols }: { symbols: string[] }) {
  const save = useSavePortfolioSettings();
  const text = symbols.join(', ');
  return (
    <p className="px-1 text-[11px] text-muted-foreground">
      Import přeskakuje:{' '}
      <InlineField
        type="text"
        tabbable
        label="Symboly, které import přeskakuje"
        value={text}
        display={<span className="underline decoration-dotted underline-offset-4">{text || 'nic'}</span>}
        onCommit={(raw) => {
          const next = raw
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean);
          if (next.join(', ') !== text) save.mutate({ skipSymbols: next });
          return null;
        }}
      />{' '}
      (drženo v Trading 212)
    </p>
  );
}

function PortfolioPage() {
  const data = usePortfolio();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: '/portfolio' });
  const refresh = useRefreshPrices();
  const tab = search.view ?? 'prehled';
  // like Majetek: a past year shows its 31. 12., the current year today
  const year = useYear();
  const now = useToday();
  const today = isoLocal(now);
  const asOf = isoLocal(mortgageAsOf(year, now));
  return (
    <div>
      <PageHeader
        title="Portfolio"
        actions={
          <>
            <Button size="sm" variant="ghost" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
              <RefreshCw className={refresh.isPending ? 'animate-spin' : ''} /> Obnovit ceny
            </Button>
            <ImportButton />
          </>
        }
      />
      {data.trades.length === 0 ? (
        <Empty title="Zatím žádné obchody">
          Nahraj export obchodů z Fio e-Brokeru (nebo portfolio z Yahoo Finance) jako CSV.
          <div className="mt-3">
            <ImportButton />
          </div>
        </Empty>
      ) : (
        <div className="space-y-2.5">
          <Tabs
            value={tab}
            onValueChange={(v) =>
              navigate({ search: (s) => ({ ...s, view: v === 'obchody' ? 'obchody' : undefined }) })
            }
          >
            <TabsList aria-label="Pohled">
              <TabsTrigger value="prehled" className="px-3">
                Přehled
              </TabsTrigger>
              <TabsTrigger value="obchody" className="px-3">
                Obchody
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {tab === 'prehled' ? (
            <Overview
              data={data}
              asOf={asOf}
              today={today}
              year={year}
              range={search.range ?? 'vse'}
              onRange={(r: Range) =>
                navigate({ search: (s) => ({ ...s, range: r === 'vse' ? undefined : r }) })
              }
            />
          ) : (
            <TradesTab data={data} asOf={asOf} today={today} year={year} />
          )}
          <SkipList symbols={data.skipSymbols} />
        </div>
      )}
    </div>
  );
}
