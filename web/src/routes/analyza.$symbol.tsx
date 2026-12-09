import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Analysis, AnalysisBlock, Verdict } from '../../shared/analysis';
import { Block } from '@/components/analysis/Blocks';
import { inline } from '@/components/analysis/Md';
import { Section } from '@/components/shell/Section';
import { NativeSelect } from '@/components/ui/native-select';
import { VERDICT_TONE } from '@/lib/analysis';
import { useAnalysis } from '@/lib/api';
import { fdate, fmoney } from '@/lib/format';
import { cn } from '@/lib/utils';

interface AnalysisSearch {
  /** an older run (YYYY-MM-DD); the latest when left out */
  date?: string;
}

export const Route = createFileRoute('/analyza/$symbol')({
  validateSearch: (s: Record<string, unknown>): AnalysisSearch => ({
    date: typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? s.date : undefined,
  }),
  component: AnalysisPage,
});

/** The verdict's colour as a left bar (the "Teď" callout). */
const VERDICT_BAR: Record<Verdict, string> = {
  Kupovat: 'border-green',
  'Kandidát na nákup': 'border-green',
  'Watchlist / malá pozice': 'border-orange',
  'Příliš těžké': 'border-orange',
  Nekupovat: 'border-red',
};

/** One step of the plan: a small question, the answer in full (it wraps, never cut). */
function Answer({ q, children }: { q: string; children: ReactNode }) {
  return (
    <div className="min-w-0 py-3">
      <dt className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{q}</dt>
      <dd className="mt-1 text-[14px] leading-snug">{children}</dd>
    </div>
  );
}

/** One key price: a small label, the number big, a muted note under it. */
function Price({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <dt className="text-[12px] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-[18px] font-semibold tracking-tight tabular-nums">{value}</dd>
      {note && <dd className="text-[12px] text-muted-foreground tabular-nums">{note}</dd>}
    </div>
  );
}

/**
 * The top: verdict and score, two sentences, the decision now in a callout, then when / how much / until when,
 * then the key prices as a row of numbers.
 */
function Decision({ a }: { a: Analysis }) {
  const c = a.currency;
  const gap = a.buyPrice !== null && a.price > 0 ? a.buyPrice / a.price - 1 : undefined;
  const pctGap =
    gap === undefined ? undefined : `${(gap * 100).toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} % od ceny`;
  return (
    <section aria-label="Rozhodnutí" className="overflow-hidden rounded-[18px] bg-card">
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span
            className={cn('inline-block rounded-full px-3 py-1 text-[13px] font-semibold', VERDICT_TONE[a.verdict])}
          >
            {a.verdict}
          </span>
          {/* the score as a number and a bar out of 10 */}
          <div className="flex items-center gap-2.5" aria-label={`Skóre ${a.score.toLocaleString('cs-CZ')} z 10`}>
            <span className="text-[12px] text-muted-foreground">Skóre</span>
            <span aria-hidden className="h-1.5 w-20 overflow-hidden rounded-full bg-raised">
              <span className="block h-full rounded-full bg-foreground/70" style={{ width: `${a.score * 10}%` }} />
            </span>
            <span className="text-[15px] font-semibold tabular-nums">
              {a.score.toLocaleString('cs-CZ')}
              <span className="text-muted-foreground"> / 10</span>
            </span>
          </div>
        </div>
        <p className="text-[16px] leading-relaxed">{inline(a.summary)}</p>
        {/* what to do now, in the verdict's colour */}
        <div className={cn('rounded-r-[12px] border-l-4 bg-raised/50 px-4 py-3', VERDICT_BAR[a.verdict])}>
          <div className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Teď</div>
          <div className="mt-0.5 text-[19px] leading-snug font-semibold">{inline(a.plan.now)}</div>
        </div>
        <dl className="grid max-md:divide-y max-md:divide-separator md:grid-cols-[1.6fr_1.2fr_0.8fr] md:gap-x-8">
          <Answer q="Kdy koupit">{inline(a.plan.when)}</Answer>
          <Answer q="Kolik">{inline(a.plan.size)}</Answer>
          <Answer q="Plán platí do">
            {fdate(a.expires)}
            <span className="block text-[12px] text-muted-foreground">další výsledky</span>
          </Answer>
        </dl>
      </div>
      <dl className="grid grid-cols-2 border-t border-separator bg-raised/30 md:grid-cols-4">
        <Price label={`Cena ${fdate(a.date)}`} value={fmoney(a.price, c)} />
        <Price
          label="Nákupní cena"
          value={a.buyPrice === null ? '—' : fmoney(a.buyPrice, c)}
          note={a.buyPrice === null ? undefined : pctGap}
        />
        <Price label="Strop vstupu" value={a.entryCeiling === null ? '—' : fmoney(a.entryCeiling, c)} />
        <Price
          label="Vnitřní hodnota"
          value={fmoney(a.intrinsic.base, c)}
          note={`${fmoney(a.intrinsic.low, c, 0)} – ${fmoney(a.intrinsic.high, c, 0)}`}
        />
      </dl>
    </section>
  );
}

/** Neighbouring `cards` blocks (advantages, risks) go in one group; every other block alone. */
function groupCards(blocks: readonly AnalysisBlock[]): AnalysisBlock[][] {
  const out: AnalysisBlock[][] = [];
  for (const b of blocks) {
    const last = out.at(-1);
    if (b.type === 'cards' && last?.length && last.at(-1)?.type === 'cards' && last.length < 2) last.push(b);
    else out.push([b]);
  }
  return out;
}

/** "1. Fundamenty: jak zdravé…" → "1. Fundamenty" for the jump links. */
const shortTitle = (t: string) => t.split(/[:?]/)[0]!.trim();

/** The section being read: the last one whose top has passed under the sticky bars. */
function useCurrentSection(key: string): string | undefined {
  const [current, setCurrent] = useState<string>();
  useEffect(() => {
    const ids = key.split('|');
    const update = () => {
      let at: string | undefined;
      for (const id of ids) {
        const el = document.getElementById(`oddil-${id}`);
        if (el && el.getBoundingClientRect().top <= 140) at = id;
      }
      // scrolled to the bottom: the last sections can be too short to reach the top, so the last one is it
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) at = ids.at(-1);
      setCurrent(at);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, [key]);
  return current;
}

function AnalysisPage() {
  const { symbol } = Route.useParams();
  const { date } = Route.useSearch();
  const navigate = useNavigate({ from: '/analyza/$symbol' });
  const { analysis: a, dates } = useAnalysis(symbol.toUpperCase(), date);
  const current = useCurrentSection(a.sections.map((s) => s.id).join('|'));
  const nav = useRef<HTMLElement>(null);
  // keep the current section's link in view inside the sideways-scrolling menu
  useEffect(() => {
    const menu = nav.current;
    if (!current || !menu) return;
    const link = menu.querySelector<HTMLElement>(`a[href="#oddil-${current}"]`);
    if (!link) return;
    const left = link.offsetLeft - menu.clientWidth / 2 + link.offsetWidth / 2;
    menu.scrollTo({ left, behavior: 'smooth' });
  }, [current]);
  return (
    // a narrower column to read, with "Na této stránce" beside it on wide screens
    <div className="mx-auto max-w-[1120px] xl:grid xl:grid-cols-[minmax(0,1fr)_13rem] xl:gap-10">
      <div className="min-w-0 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <Link
              to="/portfolio"
              search={(s) => ({ ...s, view: 'watchlist' as const })}
              className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" /> Watchlist
            </Link>
            <h1 className="text-3xl font-bold tracking-tight">
              {a.company} <span className="text-muted-foreground">{a.symbol}</span>
            </h1>
            <p className="mt-1 text-[12px] text-muted-foreground">
              Analýza ve stylu Buffetta · stav k {fdate(a.date)} · horizont 3–5+ let · {a.currency}
            </p>
          </div>
          {dates.length > 1 && (
            <NativeSelect
              aria-label="Verze analýzy"
              value={a.date}
              onChange={(e) => navigate({ search: { date: e.target.value === dates[0] ? undefined : e.target.value } })}
              className="h-8 text-sm"
            >
              {dates.map((d, i) => (
                <option key={d} value={d}>
                  {fdate(d)}
                  {i === 0 ? ' (poslední)' : ''}
                </option>
              ))}
            </NativeSelect>
          )}
        </div>

        <Decision a={a} />

        {/* jump to a section; stays under the top bar and shows where you are (narrower screens; wide ones have the side list) */}
        <nav
          ref={nav}
          aria-label="Oddíly"
          className="sticky top-[3.6rem] z-10 -mx-4 flex xl:hidden gap-x-4 overflow-x-auto bg-background/85 px-5 py-2 text-[13px] whitespace-nowrap backdrop-blur"
        >
          {a.sections.map((s) => (
            <a
              key={s.id}
              href={`#oddil-${s.id}`}
              aria-current={current === s.id ? 'location' : undefined}
              className="rounded text-muted-foreground transition-colors hover:text-foreground aria-[current=location]:font-semibold aria-[current=location]:text-foreground"
            >
              {shortTitle(s.title)}
            </a>
          ))}
        </nav>

        {a.sections.map((s) => (
          // the jump target sits clear of the top bar and the section menu
          <div key={s.id} id={`oddil-${s.id}`} className="scroll-mt-28 pt-6">
            <Section id={s.id} title={s.title} big divider={false}>
              <div className="space-y-4">
                {s.finding && (
                  <p className="px-1 text-justify text-[16px] leading-relaxed font-medium hyphens-auto">
                    {inline(s.finding)}
                  </p>
                )}
                {groupCards(s.blocks).map((g, i) =>
                  g.length === 1 ? (
                    <Block key={i} b={g[0]!} currency={a.currency} />
                  ) : (
                    // for and against, side by side
                    <div key={i} className="grid gap-2 md:grid-cols-2">
                      {g.map((b, j) => (
                        <Block key={j} b={b} currency={a.currency} />
                      ))}
                    </div>
                  ),
                )}
              </div>
            </Section>
          </div>
        ))}

        {a.sources && a.sources.length > 0 && (
          <div className="pt-6">
            <Section id="zdroje" title="Hlavní zdroje" big divider={false}>
              <ul className="list-disc space-y-1 pl-6 text-[13px] marker:text-muted-foreground">
                {a.sources.map((s) => (
                  <li key={s.url + s.label}>
                    {/^https?:\/\//.test(s.url) ? (
                      <a href={s.url} target="_blank" rel="noreferrer" className="text-blue hover:underline">
                        {s.label}
                      </a>
                    ) : (
                      s.label
                    )}
                  </li>
                ))}
              </ul>
            </Section>
          </div>
        )}
        <p className="px-1 text-[12px] text-muted-foreground italic">
          Nejde o investiční doporučení. Vlastní úsudek a vlastní riziko.
        </p>
      </div>
      <OnThisPage sections={a.sections} current={current} />
    </div>
  );
}

/** "Na této stránce": the sections as a list beside the text, the one being read marked (wide screens only). */
function OnThisPage({ sections, current }: { sections: Analysis['sections']; current?: string }) {
  return (
    <aside className="hidden xl:block">
      <nav aria-label="Na této stránce" className="sticky top-[4.6rem] max-h-[calc(100dvh-5.6rem)] overflow-y-auto">
        <p className="mb-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Na této stránce</p>
        <ul className="border-l border-separator text-[13px]">
          {sections.map((s) => (
            <li key={s.id}>
              <a
                href={`#oddil-${s.id}`}
                aria-current={current === s.id ? 'location' : undefined}
                className="-ml-px block border-l-2 border-transparent py-1 pl-3 leading-snug text-muted-foreground transition-colors hover:text-foreground aria-[current=location]:border-blue aria-[current=location]:font-semibold aria-[current=location]:text-foreground"
              >
                {shortTitle(s.title)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}
