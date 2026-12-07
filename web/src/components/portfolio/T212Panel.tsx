import { RefreshCw } from 'lucide-react';
import type { T212Status } from '../../../shared/types.ts';
import { InlineField } from '@/components/tx/InlineField';
import { Button } from '@/components/ui/button';
import { useSaveT212Mapping, useSyncT212 } from '@/lib/api';
import { Panel } from '../widgets';

const when = new Intl.DateTimeFormat('cs-CZ', {
  day: 'numeric',
  month: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** How to connect Trading 212, or its sync state and the T212 ticker → Yahoo symbol table. */
export function T212Panel({ status }: { status: T212Status | undefined }) {
  const sync = useSyncT212();
  const saveMap = useSaveT212Mapping();
  if (!status?.configured)
    return (
      <Panel title="Trading 212">
        <div className="space-y-1.5 pb-2 text-sm text-muted-foreground">
          <p>Napojení zatím není nastavené. Jak na to:</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>
              V aplikaci Trading 212: Nastavení → API → vytvořit klíč{' '}
              <b className="text-foreground">jen pro čtení</b> s oprávněními <code>account</code>,{' '}
              <code>portfolio</code>, <code>history:orders</code>. Žádné obchodování.
            </li>
            <li>
              Do souboru <code>web/.env</code> napsat <code>T212_API_KEY=…</code> a{' '}
              <code>T212_API_SECRET=…</code> (soubor se do gitu nedostane).
            </li>
            <li>
              Server se po uložení souboru sám restartuje a obchody se stáhnou (pokud ne, restartuj{' '}
              <code>npm run dev</code>).
            </li>
          </ol>
        </div>
      </Panel>
    );
  return (
    <Panel
      title="Trading 212"
      aside={
        <span className="flex items-center gap-2">
          {status.syncedAt
            ? `synchronizováno ${when.format(new Date(status.syncedAt))}`
            : 'ještě nesynchronizováno'}
          <Button size="sm" variant="ghost" disabled={sync.isPending} onClick={() => sync.mutate()}>
            <RefreshCw className={sync.isPending ? 'animate-spin' : ''} /> Synchronizovat
          </Button>
        </span>
      }
    >
      {status.error && <p className="pb-2 text-sm text-red">{status.error}</p>}
      {status.instruments.length === 0 ? (
        <p className="pb-2 text-sm text-muted-foreground">Zatím žádné nástroje.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="py-1.5 text-left font-medium">T212</th>
              <th className="py-1.5 text-left font-medium">Název</th>
              <th className="py-1.5 text-left font-medium">Měna</th>
              <th className="num py-1.5 font-medium">Symbol na Yahoo</th>
            </tr>
          </thead>
          <tbody>
            {status.instruments.map((i) => (
              <tr key={i.ticker} className="border-b border-separator/60">
                <td className="py-1.5 pr-3 font-medium">{i.ticker}</td>
                <td className="py-1.5 pr-3 text-muted-foreground">{i.name}</td>
                <td className="py-1.5 pr-3 text-muted-foreground">{i.currency}</td>
                <td className="num py-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    {i.yahoo && i.auto && (
                      <span className="rounded-full bg-raised px-1.5 text-[10px] text-muted-foreground">
                        auto
                      </span>
                    )}
                    <InlineField
                      type="text"
                      tabbable
                      label={`Symbol na Yahoo pro ${i.ticker}`}
                      value={i.yahoo ?? ''}
                      display={
                        i.yahoo ? (
                          <span className="underline decoration-dotted underline-offset-4">{i.yahoo}</span>
                        ) : (
                          <span className="text-red">nenamapováno</span>
                        )
                      }
                      onCommit={(raw) => {
                        if (raw.trim().toUpperCase() !== (i.yahoo ?? ''))
                          saveMap.mutate({ ticker: i.ticker, symbol: raw });
                        return null;
                      }}
                    />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}
