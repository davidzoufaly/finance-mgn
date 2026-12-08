import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { RefreshCw, Upload } from 'lucide-react';
import { useRef } from 'react';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { type Mix, Overview, PortfolioHero, type Range } from '../components/portfolio/Overview';
import { TradesTab } from '../components/portfolio/TradesTab';
import { WatchlistTab } from '../components/portfolio/WatchlistTab';
import { Empty } from '../components/widgets';
import { useImportPortfolio, usePortfolio, useRefreshPrices, useSyncT212 } from '../lib/api';
import { mortgageAsOf } from '../lib/mortgage';
import { isoLocal } from '../lib/portfolio';
import { useToday, useYear } from '../lib/year';

const RANGE_IDS = ['1m', '3m', '6m', 'ytd', '1r', '3r', '5r', 'vse'] as const;

export interface PortfolioSearch {
  view?: 'prehled' | 'obchody' | 'watchlist';
  range?: '1m' | '3m' | '6m' | 'ytd' | '1r' | '3r' | '5r' | 'vse';
  /** the heatmap / donut split: by sector or region (by position when left out) */
  mix?: 'odvetvi' | 'region';
}

export const Route = createFileRoute('/portfolio')({
  validateSearch: (s: Record<string, unknown>): PortfolioSearch => ({
    view: s.view === 'obchody' || s.view === 'prehled' || s.view === 'watchlist' ? s.view : undefined,
    range: RANGE_IDS.includes(s.range as (typeof RANGE_IDS)[number])
      ? (s.range as (typeof RANGE_IDS)[number])
      : undefined,
    mix: s.mix === 'odvetvi' || s.mix === 'region' ? s.mix : undefined,
  }),
  component: PortfolioPage,
});

/** "Importovat obchody": opens the file picker and uploads a Fio e-Broker export (skill /fio-ebroker-export). */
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

function PortfolioPage() {
  const data = usePortfolio();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: '/portfolio' });
  const refresh = useRefreshPrices();
  const sync = useSyncT212();
  const tab = search.view ?? 'prehled';
  // like Majetek: a past year shows its 31. 12., the current year today
  const year = useYear();
  const now = useToday();
  const today = isoLocal(now);
  const asOf = isoLocal(mortgageAsOf(year, now));
  // tabs on the left, price refresh and import on the right, under the headline
  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Tabs
        value={tab}
        onValueChange={(v) =>
          navigate({
            search: (s) => ({ ...s, view: v === 'obchody' || v === 'watchlist' ? v : undefined }),
          })
        }
      >
        <TabsList aria-label="Pohled">
          <TabsTrigger value="prehled" className="px-3">
            Přehled
          </TabsTrigger>
          <TabsTrigger value="obchody" className="px-3">
            Obchody
          </TabsTrigger>
          <TabsTrigger value="watchlist" className="px-3">
            Watchlist
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          disabled={refresh.isPending || sync.isPending}
          onClick={() => {
            // prices from Yahoo and the latest Trading 212 trades, in one go
            refresh.mutate();
            if (data.t212?.configured) sync.mutate();
          }}
        >
          <RefreshCw className={refresh.isPending || sync.isPending ? 'animate-spin' : ''} /> Obnovit ceny
        </Button>
        <ImportButton />
      </div>
    </div>
  );
  return (
    <div>
      <PageHeader title="Portfolio" />
      {data.trades.length === 0 ? (
        <Empty title="Zatím žádné obchody">
          Nahraj export obchodů z Fio e-Brokeru (skill /fio-ebroker-export), nebo spusť{' '}
          <code>npm run import:fio</code>.
          <div className="mt-3">
            <ImportButton />
          </div>
        </Empty>
      ) : (
        <div className="space-y-2.5">
          <PortfolioHero data={data} asOf={asOf} today={today} />
          {toolbar}
          {tab === 'prehled' ? (
            <Overview
              data={data}
              asOf={asOf}
              today={today}
              year={year}
              range={search.range ?? 'ytd'}
              mix={search.mix ?? 'pozice'}
              onMix={(m: Mix) =>
                // the switch sits mid-page: stay where you are
                navigate({ search: (s) => ({ ...s, mix: m === 'pozice' ? undefined : m }), resetScroll: false })
              }
              onRange={(r: Range) =>
                navigate({ search: (s) => ({ ...s, range: r === 'ytd' ? undefined : r }), resetScroll: false })
              }
            />
          ) : tab === 'watchlist' ? (
            <WatchlistTab data={data} asOf={asOf} today={today} />
          ) : (
            <TradesTab data={data} asOf={asOf} today={today} year={year} />
          )}
        </div>
      )}
    </div>
  );
}
