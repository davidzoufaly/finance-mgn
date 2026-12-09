import { Fragment, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * The analysis's small markdown: paragraphs (blank line), `- ` lists, **bold**, *italic*, [text](https://…).
 * Built as React elements, never as HTML, so a report can't inject markup.
 */
const INLINE = /\*\*(.+?)\*\*|\*(.+?)\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;

/**
 * Status emoji become the app's own marks: ✅ ⚠️ ❌ a coloured dot with a word, the market lights 🟢 🟡 🟠 🔴
 * a dot alone (the word follows in the text). Reports keep working whatever the skill writes.
 */
const MARKS: Record<string, { dot: string; word?: string; label: string }> = {
  '✅': { dot: 'bg-green', word: 'ano', label: 'ano' },
  '⚠': { dot: 'bg-orange', word: 'výhrada', label: 'výhrada' },
  '❌': { dot: 'bg-red', word: 'ne', label: 'ne' },
  '🟢': { dot: 'bg-green', label: 'zelená' },
  '🟡': { dot: 'bg-yellow-400', label: 'žlutá' },
  '🟠': { dot: 'bg-orange', label: 'oranžová' },
  '🔴': { dot: 'bg-red', label: 'červená' },
};
const MARK = /(✅|⚠\uFE0F?|❌|🟢|🟡|🟠|🔴)\s?/u;

function Mark({ emoji }: { emoji: string }) {
  const m = MARKS[emoji.replace('\uFE0F', '')];
  if (!m) return null;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap align-baseline ${m.word ? '' : 'mr-1.5'}`}
      aria-label={m.word ? undefined : m.label}
    >
      <span aria-hidden className={`inline-block size-2 shrink-0 rounded-full ${m.dot}`} />
      {m.word && <span>{m.word}</span>}
    </span>
  );
}

export function inline(s: string): ReactNode[] {
  const parts = s.split(MARK);
  if (parts.length > 1)
    return parts.flatMap((p, i) =>
      i % 2 === 1 ? [<Mark key={`m${i}`} emoji={p} />] : p ? [<Fragment key={`t${i}`}>{inlineText(p)}</Fragment>] : [],
    );
  return inlineText(s);
}

function inlineText(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of s.matchAll(INLINE)) {
    if (m.index > at) out.push(s.slice(at, m.index));
    const k = m.index;
    if (m[1] !== undefined)
      out.push(
        <strong key={k} className="font-semibold">
          {inlineText(m[1])}
        </strong>,
      );
    else if (m[2] !== undefined) out.push(<em key={k}>{inlineText(m[2])}</em>);
    else
      out.push(
        <a key={k} href={m[4]} target="_blank" rel="noreferrer" className="text-blue hover:underline">
          {m[3]}
        </a>,
      );
    at = k + m[0].length;
  }
  if (at < s.length) out.push(s.slice(at));
  return out;
}

export function Md({ text, className }: { text: string; className?: string }) {
  const paras = text
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n\s*\n/);
  return (
    <div className={cn('space-y-2 text-justify text-[14px] leading-relaxed hyphens-auto', className)}>
      {paras.map((p, i) => {
        const lines = p.split('\n');
        if (lines.every((l) => /^\s*[-*]\s+/.test(l)))
          return (
            <ul key={i} className="list-disc space-y-1 pl-5 marker:text-muted-foreground">
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*[-*]\s+/, ''))}</li>
              ))}
            </ul>
          );
        return (
          <p key={i}>
            {lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {inline(l)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
