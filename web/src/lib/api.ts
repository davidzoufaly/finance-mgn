import { queryOptions, useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import type { Analysis, AnalysisSummary } from '../../shared/analysis.ts';
import { toast } from 'sonner';
import type {
  Category,
  FinanceState,
  ImportSummary,
  Mortgage,
  PortfolioData,
  Plan,
  Settings,
  SnapshotInput,
  Transaction,
  TransactionInput,
  WatchAction,
} from '../../shared/types.ts';
import { applyTxAdd, applyTxDelete, applyTxEdit, revertFields } from './optimistic.ts';
import type { MarketQuote } from './market.ts';
import { importMessage } from './portfolioImport';
import { useYear } from './year.ts';

const call = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
  const res = await fetch(`/api${url}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
};

export const stateQuery = (year: number) =>
  queryOptions({
    queryKey: ['state', year],
    queryFn: () => call<FinanceState>('GET', `/state?year=${year}`),
  });

export const useFinance = (year: number) => useSuspenseQuery(stateQuery(year)).data;

const useMut = <V>(fn: (v: V) => Promise<unknown>) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['state'] }),
    onError: (e) => toast.error(e.message),
  });
};

export const useSavePlan = () =>
  useMut((p: Plan) => call('PUT', `/plans/${p.year}/${encodeURIComponent(p.categoryId)}`, p));
export const useCopyPlans = () =>
  useMut(({ from, to }: { from: number; to: number }) => call('POST', `/plans/${to}/copy-from/${from}`));

export const useSaveCategory = () =>
  useMut(({ year, ...c }: Category & { year: number }) =>
    call('PUT', `/categories/${year}/${encodeURIComponent(c.id)}`, c),
  );
export const useDeleteCategory = () =>
  useMut(({ year, id }: { year: number; id: string }) =>
    call('DELETE', `/categories/${year}/${encodeURIComponent(id)}`),
  );

export const useSaveSnapshot = () =>
  useMut(({ id, ...s }: SnapshotInput & { id?: number }) =>
    id ? call('PUT', `/snapshots/${id}`, s) : call('POST', '/snapshots', s),
  );
export const useDeleteSnapshot = () => useMut((id: number) => call('DELETE', `/snapshots/${id}`));

export const useSaveSettings = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ year, ...s }: Settings & { year: number }) => call('PUT', `/settings?year=${year}`, s),
    // one at a time, in click order: the server stores whatever arrives last
    scope: { id: 'settings' },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['state'] }),
    onError: (e) => {
      toast.error(e.message);
      qc.invalidateQueries({ queryKey: ['state'] });
    },
  });
};

export const mortgageQuery = queryOptions({
  queryKey: ['mortgage'],
  queryFn: () => call<{ mortgage: Mortgage | null }>('GET', '/mortgage').then((r) => r.mortgage),
});
export const useMortgage = () => useSuspenseQuery(mortgageQuery).data;

/** Expenses in the mortgage's payment category. Keyed under 'state', so adding a transaction refreshes it. */
export const mortgagePaymentsQuery = queryOptions({
  queryKey: ['state', 'mortgage-payments'],
  queryFn: () => call<{ payments: Transaction[] }>('GET', '/mortgage/payments').then((r) => r.payments),
});
export const useMortgagePayments = () => useSuspenseQuery(mortgagePaymentsQuery).data;

const MORTGAGE_KEY = ['mortgage'];
/**
 * After the last queued mortgage change settles, load the server's copy. Not earlier: a refetch after
 * the first of two quick edits would paint over the second one's optimistic state, and the next edit
 * would be built on that and drop it.
 */
const settleMortgage = (qc: ReturnType<typeof useQueryClient>) => {
  if (qc.isMutating({ mutationKey: MORTGAGE_KEY }) > 1) return;
  void qc.invalidateQueries({ queryKey: MORTGAGE_KEY });
  void qc.invalidateQueries({ queryKey: ['state', 'mortgage-payments'] });
};

/** Saves the whole mortgage; the page shows the change at once and rolls back if the server says no. */
export const useSaveMortgage = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: MORTGAGE_KEY,
    mutationFn: (m: Mortgage) => call('PUT', '/mortgage', m),
    // one at a time, in click order (saves and deletes alike)
    scope: { id: 'mortgage' },
    onMutate: async (m) => {
      await qc.cancelQueries({ queryKey: MORTGAGE_KEY });
      const prev = qc.getQueryData<Mortgage | null>(MORTGAGE_KEY);
      qc.setQueryData(MORTGAGE_KEY, m);
      return { prev };
    },
    onError: (e, _m, ctx) => {
      qc.setQueryData(MORTGAGE_KEY, ctx?.prev ?? null);
      toast.error(e.message);
    },
    onSettled: () => settleMortgage(qc),
  });
};
export const useDeleteMortgage = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: MORTGAGE_KEY,
    mutationFn: () => call('DELETE', '/mortgage'),
    scope: { id: 'mortgage' },
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: MORTGAGE_KEY });
      const prev = qc.getQueryData<Mortgage | null>(MORTGAGE_KEY);
      qc.setQueryData(MORTGAGE_KEY, null);
      return { prev };
    },
    onError: (e, _v, ctx) => {
      qc.setQueryData(MORTGAGE_KEY, ctx?.prev ?? null);
      toast.error(e.message);
    },
    onSettled: () => settleMortgage(qc),
  });
};

// ---------- portfolio ----------
export const portfolioQuery = queryOptions({
  queryKey: ['portfolio'],
  queryFn: () => call<PortfolioData>('GET', '/portfolio'),
  // the server refreshes stale prices in the background: look again until it is done
  refetchInterval: (q) => (q.state.data?.stale ? 20_000 : false),
});
export const usePortfolio = () => useSuspenseQuery(portfolioQuery).data;

/** Today's move of the markets in the Portfolio strip; asked again every minute, while the page is open. */
export const marketQuery = queryOptions({
  queryKey: ['market'],
  queryFn: () => call<{ quotes: MarketQuote[] }>('GET', '/market').then((r) => r.quotes),
  refetchInterval: 60_000,
  staleTime: 30_000,
});

/** Uploads a Fio e-Broker export (the shared `call` only sends JSON). */
export const useImportPortfolio = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      const res = await fetch('/api/portfolio/import', {
        method: 'POST',
        headers: { 'content-type': 'text/csv' },
        body: await file.text(),
      });
      const data = (await res.json().catch(() => ({}))) as ImportSummary & { error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      return data;
    },
    onSuccess: (r) => {
      toast(importMessage(r));
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
    },
    onError: (e) => toast.error(e.message),
  });
};

/** A dividend (or other cash) typed in by hand, and its removal. */
export const useAddCash = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (c: { date: string; symbol: string; amount: number; note: string }) =>
      call('POST', '/portfolio/cash', c),
    onSuccess: () => {
      toast('Přidáno');
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
    },
    onError: (e) => toast.error(e.message),
  });
};
export const useDeleteCash = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call('DELETE', `/portfolio/cash/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portfolio'] }),
    onError: (e) => toast.error(e.message),
  });
};

export const useSyncT212 = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => call<{ added: number; error?: string }>('POST', '/portfolio/t212/sync'),
    onSuccess: (r) => {
      if (r.error) toast.error(r.error);
      else toast(r.added ? `Trading 212: ${r.added} nových obchodů` : 'Trading 212: nic nového');
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
    },
    onError: (e) => toast.error(e.message),
  });
};

export const useSaveT212Mapping = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (m: { ticker: string; symbol: string }) => call('PUT', '/portfolio/t212/mapping', m),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portfolio'] }),
    onError: (e) => toast.error(e.message),
  });
};

export const useRefreshPrices = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => call<{ unknown: string[]; failed: string[] }>('POST', '/portfolio/refresh'),
    onSuccess: (r) => {
      if (r.failed.length) toast.error(`Ceny se nepodařilo načíst: ${r.failed.join(', ')}`);
      else toast('Ceny obnoveny');
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
    },
    onError: (e) => toast.error(e.message),
  });
};

const UNDO_MS = 6000;

/** Applies `change` to the cached state optimistically; returns a rollback function. */
const useOptimistic = () => {
  const qc = useQueryClient();
  const year = useYear();
  const key = ['state', year];
  return {
    current: (id: number) => qc.getQueryData<FinanceState>(key)?.transactions.find((t) => t.id === id),
    invalidate: () => qc.invalidateQueries({ queryKey: ['state'] }),
    apply: async (change: (s: FinanceState) => FinanceState) => {
      await qc.cancelQueries({ queryKey: key });
      const snapshot = qc.getQueryData<FinanceState>(key);
      if (snapshot) qc.setQueryData<FinanceState>(key, change(snapshot));
      return () => qc.setQueryData(key, snapshot);
    },
  };
};

export const useUpdateTransaction = () => {
  const { apply, invalidate, current } = useOptimistic();
  /** Reverts only the fields that edit (prev -> next) changed, on top of the current value. */
  const undo = (prev: Transaction, next: Transaction): void => {
    const cur = current(next.id);
    if (cur) update(revertFields(cur, prev, next), cur);
    else update(prev, next);
  };
  const update = (next: Transaction, prev: Transaction): void => {
    if (next.id < 0) {
      toast('Ještě se ukládá…');
      return;
    }
    void (async () => {
      const rollback = await apply((s) => applyTxEdit(s, next));
      try {
        const { id, ...body } = next;
        await call('PUT', `/transactions/${id}`, body);
        toast('Uloženo', { action: { label: 'Zpět', onClick: () => undo(prev, next) }, duration: UNDO_MS });
      } catch (err) {
        rollback();
        toast.error((err as Error).message);
      }
      await invalidate();
    })();
  };
  return { update };
};

export const useRemoveTransaction = () => {
  const { apply, invalidate } = useOptimistic();
  const remove = (tx: Transaction): void => {
    if (tx.id < 0) {
      toast('Ještě se ukládá…');
      return;
    }
    void (async () => {
      const rollback = await apply((s) => applyTxDelete(s, tx.id));
      try {
        await call('DELETE', `/transactions/${tx.id}`);
        const { id: _id, ...prev } = tx;
        toast('Smazáno', {
          action: {
            label: 'Zpět',
            onClick: () =>
              void call('POST', '/transactions', prev).then(invalidate, (e: Error) => toast.error(e.message)),
          },
          duration: UNDO_MS,
        });
      } catch (err) {
        rollback();
        toast.error((err as Error).message);
      }
      await invalidate();
    })();
  };
  return { remove };
};

export const useAddTransaction = () => {
  const { apply, invalidate } = useOptimistic();
  const add = async (input: TransactionInput): Promise<void> => {
    const rollback = await apply((s) => applyTxAdd(s, { ...input, id: -Date.now() }));
    try {
      const { id } = await call<{ id: number }>('POST', '/transactions', input);
      toast('Přidáno', {
        action: {
          label: 'Zpět',
          onClick: () =>
            void call('DELETE', `/transactions/${id}`).then(invalidate, (e: Error) => toast.error(e.message)),
        },
        duration: UNDO_MS,
      });
    } catch (err) {
      rollback();
      toast.error((err as Error).message);
      throw err;
    }
    await invalidate();
  };
  return { add };
};

// ---------- watchlist ----------
const useWatchMut = <V>(fn: (v: V) => Promise<unknown>, done?: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      if (done) toast(done);
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
    },
    onError: (e) => toast.error(e.message),
  });
};
/** Adds a stock from a Yahoo link or ticker; the server checks Yahoo knows it. */
export const useAddWatch = () =>
  useWatchMut((input: string) => call<{ id: number }>('POST', '/portfolio/watchlist', { input }), 'Přidáno na watchlist');
export const useUpdateWatch = () =>
  useWatchMut(
    ({
      id,
      patch,
    }: {
      id: number;
      patch: { action?: WatchAction; note?: string; active?: boolean; targetPrice?: number | null };
    }) => call('PUT', `/portfolio/watchlist/${id}`, patch),
  );
export const useWatchDone = () => useWatchMut((id: number) => call('POST', `/portfolio/watchlist/${id}/done`));
export const useWatchReopen = () => useWatchMut((id: number) => call('POST', `/portfolio/watchlist/${id}/reopen`));
/** The free ideas note; saved quietly (no toast), the page keeps what was typed. */
/** Saves the active list's order (first = top priority). */
export const useReorderWatch = () =>
  useWatchMut((ids: number[]) => call('PUT', '/portfolio/watchlist-order', { ids }));
export const useSaveWatchNotes = () =>
  useWatchMut((text: string) => call('PUT', '/portfolio/watchlist-notes', { text }));
export const useDeleteWatch = () => useWatchMut((id: number) => call('DELETE', `/portfolio/watchlist/${id}`));

// ---------- strategy: investing rules in the /stock-analysis skill's markdown file, general ones in the db ----------
export type StrategyCategory = 'investing' | 'general';
type StrategyData = { investing: string[]; general: string[]; path: string };
export const strategyQuery = queryOptions({
  queryKey: ['strategy'],
  queryFn: () => call<StrategyData>('GET', '/portfolio/strategy'),
});
export const useStrategy = () => useSuspenseQuery(strategyQuery).data;
/** Saves one category's whole list; the list shows the new one at once and goes back if saving fails. */
export const useSaveStrategy = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ category, items }: { category: StrategyCategory; items: string[] }) =>
      call('PUT', '/portfolio/strategy', { category, items }),
    onMutate: async ({ category, items }) => {
      await qc.cancelQueries({ queryKey: ['strategy'] });
      const prev = qc.getQueryData<StrategyData>(['strategy']);
      if (prev) qc.setQueryData(['strategy'], { ...prev, [category]: items });
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(['strategy'], ctx.prev);
      toast.error(e.message);
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['strategy'] }),
  });
};

// ---------- stock analyses: the /stock-analysis skill's reports, read-only ----------
export const analysesQuery = queryOptions({
  queryKey: ['analyses'],
  queryFn: () => call<{ analyses: AnalysisSummary[] }>('GET', '/portfolio/analyses'),
});
/** The latest analysis of each symbol (the watchlist links to them). Not suspending: the list works without it. */
export const useAnalyses = () => useQuery(analysesQuery).data?.analyses ?? [];

export const analysisQuery = (symbol: string, date?: string) =>
  queryOptions({
    queryKey: ['analysis', symbol, date ?? 'latest'],
    queryFn: () =>
      call<{ analysis: Analysis; dates: string[] }>(
        'GET',
        `/portfolio/analyses/${encodeURIComponent(symbol)}${date ? `?date=${date}` : ''}`,
      ),
  });
export const useAnalysis = (symbol: string, date?: string) => useSuspenseQuery(analysisQuery(symbol, date)).data;
