import { queryOptions, useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import type {
  Category,
  FinanceState,
  Plan,
  Settings,
  SnapshotInput,
  Transaction,
  TransactionInput,
} from '../../shared/types.ts';
import { applyTxAdd, applyTxDelete, applyTxEdit, revertFields } from './optimistic.ts';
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
  queryOptions({ queryKey: ['state', year], queryFn: () => call<FinanceState>('GET', `/state?year=${year}`) });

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
          action: { label: 'Zpět', onClick: () => void call('POST', '/transactions', prev).then(invalidate, (e: Error) => toast.error(e.message)) },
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
          onClick: () => void call('DELETE', `/transactions/${id}`).then(invalidate, (e: Error) => toast.error(e.message)),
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
