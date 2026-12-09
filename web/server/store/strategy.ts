import type { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';

/**
 * The investing strategy: one markdown file, a bullet per rule. It lives in the /stock-analysis skill, which
 * reads it as the source of truth; the Portfolio → Strategie tab edits it.
 */
export const STRATEGY_PATH =
  process.env.STRATEGY_MD ?? resolve(homedir(), '.claude/skills/stock-analysis/STRATEGY.md');

const DEFAULT_HEADER = `# Moje strategie

Zdroj pravdy pro moji investiční strategii. Edituje se ze záložky Portfolio → Strategie ve finance-mgn appce (nebo ručně). Každá odrážka = jedno pravidlo.
`;

const BULLET = /^[-*+]\s+(.*)$/;

export interface StrategyDoc {
  /** everything above the first bullet, kept as written */
  header: string;
  items: string[];
}

/** Bullets become items (an indented line under a bullet continues it); text above the first bullet is the header. */
export function parseStrategy(md: string): StrategyDoc {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const first = lines.findIndex((l) => BULLET.test(l));
  if (first === -1) return { header: md.trim() ? `${md.trimEnd()}\n` : DEFAULT_HEADER, items: [] };
  const items: string[] = [];
  for (const line of lines.slice(first)) {
    const m = BULLET.exec(line);
    if (m) items.push((m[1] ?? '').trim());
    else if (/^\s+\S/.test(line) && items.length > 0) items[items.length - 1] += ` ${line.trim()}`;
  }
  return { header: `${lines.slice(0, first).join('\n').trimEnd()}\n`, items: items.filter((i) => i !== '') };
}

/** One line per item: line breaks inside an item would break the list. */
export const cleanItem = (s: string) => s.replace(/\s+/g, ' ').trim();

export function serializeStrategy(doc: StrategyDoc): string {
  const items = doc.items.map(cleanItem).filter((i) => i !== '');
  const header = doc.header.trim() ? `${doc.header.trimEnd()}\n\n` : '';
  return `${header}${items.map((i) => `- ${i}`).join('\n')}\n`;
}

const readText = (path: string) => {
  try {
    return readFileSync(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw e;
  }
};

export function makeStrategyStore(path = STRATEGY_PATH) {
  return {
    path,
    list: (): string[] => parseStrategy(readText(path)).items,
    /** Replaces the list; the header stays. Written to a temp file first so a crash never leaves half a file. */
    save(items: string[]) {
      const doc = parseStrategy(readText(path));
      mkdirSync(dirname(path), { recursive: true });
      const tmp = `${path}.tmp`;
      writeFileSync(tmp, serializeStrategy({ header: doc.header, items }));
      renameSync(tmp, path);
    },
  };
}
export type StrategyStore = ReturnType<typeof makeStrategyStore>;

/** Strategie → Obecné: the general (non-investing) rules, kept in the database, not in the skill. */
export function makeGeneralStrategyStore(db: DatabaseSync) {
  return {
    list: (): string[] =>
      (db.prepare('SELECT text FROM strategy_general ORDER BY position').all() as { text: string }[]).map(
        (r) => r.text,
      ),
    /** Replaces the whole list in one transaction. */
    save(items: string[]) {
      const clean = items.map(cleanItem).filter((i) => i !== '');
      db.exec('BEGIN');
      try {
        db.exec('DELETE FROM strategy_general');
        const insert = db.prepare('INSERT INTO strategy_general (position, text) VALUES (?, ?)');
        clean.forEach((text, i) => insert.run(i, text));
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
export type GeneralStrategyStore = ReturnType<typeof makeGeneralStrategyStore>;
