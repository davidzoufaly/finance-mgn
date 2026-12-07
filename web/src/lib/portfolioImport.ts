import type { ImportSummary } from '../../shared/types.ts';
import { isFioCashCsv, isFioCsv } from './fioCsv';

/** Why a file can't be imported (only the Fio e-Broker exports can: trades or cash), or null when it can. */
export function notFioReason(text: string): string | null {
  if (isFioCsv(text) || isFioCashCsv(text)) return null;
  if (/^﻿?Symbol,Current Price/.test(text))
    return 'Import z Yahoo Finance už aplikace nepoužívá. Stáhni export z Fio e-Brokeru (skill /fio-ebroker-export).';
  return 'Tohle není export obchodů z Fio e-Brokeru (skill /fio-ebroker-export).';
}

/** The toast / console line after an import: what came in, and which symbols Yahoo had no price for. */
export function importMessage(s: ImportSummary): string {
  if (s.balances) return `Importována hotovost Fio: ${s.balances.map((b) => b.currency).join(', ') || 'nic'}`;
  const cash = s.cash ? `${s.cash} dividend, daní a poplatků` : '';
  return [
    s.imported === 0 && cash
      ? `Importováno ${cash} (obchody beze změny)`
      : `Importováno ${s.imported} obchodů`,
    s.imported === 0 ? '' : cash,
    s.unknown.length ? `neznámé: ${s.unknown.join(', ')}` : '',
    s.failed.length ? `ceny nedostupné: ${s.failed.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
