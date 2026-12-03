import { queryOptions, useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import type {
  Category,
  FinanceState,
  Plan,
  Settings,
  SnapshotInput,
  TransactionInput,
} from '../../shared/types.ts';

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
  queryOptions({ queryKey: ['state', year], queryFn: () => call<FinanceState>('GET', `/state?year=${year}`) });

export const useFinance = (year: number) => useSuspenseQuery(stateQuery(year)).data;

const useMut = <V>(fn: (v: V) => Promise<unknown>) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ['state'] }) });
};

export const useSaveTransaction = () =>
  useMut(({ id, ...t }: TransactionInput & { id?: number }) =>
    id ? call('PUT', `/transactions/${id}`, t) : call('POST', '/transactions', t),
  );
export const useDeleteTransaction = () => useMut((id: number) => call('DELETE', `/transactions/${id}`));

export const useSavePlan = () =>
  useMut((p: Plan) => call('PUT', `/plans/${p.year}/${encodeURIComponent(p.categoryId)}`, p));
export const useCopyPlans = () =>
  useMut(({ from, to }: { from: number; to: number }) => call('POST', `/plans/${to}/copy-from/${from}`));

export const useSaveCategory = () =>
  useMut((c: Category) => call('PUT', `/categories/${encodeURIComponent(c.id)}`, c));
export const useDeleteCategory = () =>
  useMut((id: string) => call('DELETE', `/categories/${encodeURIComponent(id)}`));

export const useSaveSnapshot = () =>
  useMut(({ id, ...s }: SnapshotInput & { id?: number }) =>
    id ? call('PUT', `/snapshots/${id}`, s) : call('POST', '/snapshots', s),
  );
export const useDeleteSnapshot = () => useMut((id: number) => call('DELETE', `/snapshots/${id}`));

export const useSaveSettings = () => useMut((s: Settings) => call('PUT', '/settings', s));
