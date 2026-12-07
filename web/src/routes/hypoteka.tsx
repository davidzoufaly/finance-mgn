import { createFileRoute } from '@tanstack/react-router';
import { ChevronRight, Plus, Trash2 } from 'lucide-react';
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import type { Mortgage, MortgageExtra, MortgageRate } from '../../shared/types.ts';
import { ChartBox, GroupedBars, Lines, type SeriesRow } from '../components/charts';
import { PageHeader } from '@/components/shell/PageHeader';
import { InlineField } from '@/components/tx/InlineField';
import { Button } from '@/components/ui/button';
import { EditableNumber, Empty, type Kpi, Panel, Tile } from '../components/widgets';
import { useDeleteMortgage, useFinance, useMortgage, useMortgagePayments, useSaveMortgage } from '../lib/api';
import { MONTHS } from '../lib/calc';
import { fczk, fdate, fpct } from '../lib/format';
import {
  addMonths,
  checkPayments,
  mortgageAsOf,
  mortgageByYear,
  mortgageSchedule,
  mortgageStatus,
  nextFreeExtra,
  type PaymentCheck,
  type PaymentState,
} from '../lib/mortgage';
import { useToday, useYear } from '../lib/year';
import { Tooltip as TooltipPrimitive } from 'radix-ui';
import { toast } from 'sonner';

export const Route = createFileRoute('/hypoteka')({ component: MortgagePage });

const p2 = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 2 });
/** 0.0489 → "4,89 %" */
const frate = (r: number) => `${p2.format(r * 100)} %`;
/** 125 → "10 r 5 měs." */
const monthsText = (n: number) => {
  const y = Math.floor(n / 12);
  const m = n % 12;
  return [y ? `${y} r` : '', m || !y ? `${m} měs.` : ''].filter(Boolean).join(' ');
};
/** charts are in thousands of CZK, like the rest of the app */
const k = (n: number) => n / 1000;
const isoDay = (d: Date) => d.toLocaleDateString('sv-SE');
/** A real calendar day (Date.parse would roll 2026-02-30 over to 2. 3.). */
const isDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, mo, d] = s.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, mo - 1, d)).toISOString().slice(0, 10) === s;
};

const KPI_TONE = { good: 'text-green', bad: 'text-red', neutral: '' } as const;

/**
 * The small KPI row, drawn like Majetek's milestone row: label and note on the left, the value on
 * the right; the cards share the full width whatever their count.
 */
function SmallKpis({ cells }: { cells: (Kpi | null)[] }) {
  const shown = cells.filter((c): c is Kpi => c !== null);
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
      {shown.map((c) => (
        <div key={c.label} className="flex items-baseline gap-2 rounded-[14px] bg-card px-3 py-2">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[11px] text-muted-foreground">{c.label}</span>
            <span className="block truncate text-[11px] text-muted-foreground tabular-nums">{c.sub}</span>
          </span>
          <span
            className={`shrink-0 text-[15px] font-semibold tabular-nums ${KPI_TONE[c.tone ?? 'neutral']}`}
          >
            {c.value}
          </span>
        </div>
      ))}
    </div>
  );
}

const STATE_DOT: Record<PaymentState, string> = {
  paid: 'bg-green',
  partial: 'bg-orange',
  missing: 'bg-red',
  pending: 'bg-transparent ring-1 ring-orange',
  upcoming: 'bg-transparent ring-1 ring-muted-foreground/40',
};
const STATE_TEXT: Record<PaymentState, string> = {
  paid: 'zaplaceno',
  partial: 'zaplaceno jen zčásti',
  missing: 'chybí ve výdajích',
  pending: 'čeká se na platbu',
  upcoming: 'teprve přijde',
};
const STATE_COLOR: Record<PaymentState, string> = {
  paid: 'var(--color-green)',
  partial: 'var(--color-orange)',
  missing: 'var(--color-red)',
  pending: 'var(--color-orange)',
  upcoming: 'transparent',
};

/** A tooltip row like the charts' (.ts-chart-tooltip): swatch · label · value. */
function TipRow({ color, label, value }: { color?: string; label: string; value: string }) {
  return (
    <div className="grid grid-cols-[0.55rem_minmax(0,1fr)_auto] items-center gap-x-[0.4rem]">
      <span
        className="size-[0.55rem] rounded-[0.15rem] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]"
        style={{ background: color ?? 'transparent' }}
      />
      <span className="max-w-48 truncate">{label}</span>
      <span className="pl-3 text-right tabular-nums">{value}</span>
    </div>
  );
}

/** One payment's status against the expenses, as a dot; hover or focus shows what matched, in a chart-style tooltip. */
function PaymentDot({ c }: { c: PaymentCheck | undefined }) {
  if (!c) return null;
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>
        <span
          role="img"
          tabIndex={0}
          aria-label={`${fdate(c.date)}: ${STATE_TEXT[c.state]}`}
          className={`inline-block size-2 shrink-0 cursor-default rounded-full outline-none focus-visible:ring-2 focus-visible:ring-blue ${STATE_DOT[c.state]}`}
        />
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side="right"
          sideOffset={10}
          collisionPadding={8}
          className="z-50 rounded-[10px] border border-separator bg-raised px-[0.55rem] py-[0.4rem] text-[10.5px] leading-[1.3] font-medium whitespace-nowrap text-foreground shadow-[0_6px_24px_rgb(0_0_0/0.14)]"
        >
          <div className="mb-[0.3rem] font-[650]">
            Splátka {fdate(c.date)} ·{' '}
            <span style={{ color: c.state === 'upcoming' ? undefined : STATE_COLOR[c.state] }}>
              {STATE_TEXT[c.state]}
            </span>
          </div>
          <TipRow label="Splatné" value={fczk(c.due)} />
          {c.txs.map((t) => (
            <TipRow
              key={t.id}
              color="var(--color-green)"
              label={`${fdate(t.date)}${t.description ? ` · ${t.description}` : ''}`}
              value={fczk(t.amount)}
            />
          ))}
          {c.state === 'partial' && (
            <TipRow color="var(--color-red)" label="Chybí" value={fczk(c.due - c.paid)} />
          )}
          {c.state === 'paid' && c.paid - c.due >= 1 && <TipRow label="Navíc" value={fczk(c.paid - c.due)} />}
          {c.state === 'missing' && (
            <div className="mt-[0.2rem] text-muted-foreground">ve výdajích nic není</div>
          )}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

/** A category's value in the picker: parent and name (ids differ between years). */
const catKey = (c: { parent: string; name: string } | undefined) => (c ? `${c.parent}\u0000${c.name}` : '');

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Smazat ${label}`}
      title="Smazat"
      onClick={onClick}
      className="shrink-0 rounded-md p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-red focus-visible:opacity-100"
    >
      <Trash2 className="size-3.5" />
    </button>
  );
}

function AddRow({ onClick, children = 'Přidat' }: { onClick: () => void; children?: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="my-1 inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
    >
      <Plus className="size-3.5" /> {children}
    </button>
  );
}

/** A label on the left, an editable value on the right (the panels' parameter rows). */
function ParamRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-separator/60 py-1.5 text-sm last:border-b-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{children}</span>
    </div>
  );
}

function DateField({
  value,
  label,
  onSave,
}: { value: string; label: string; onSave: (iso: string) => void }) {
  return (
    <InlineField
      type="date"
      tabbable
      label={label}
      value={value}
      display={
        <span className="underline decoration-muted-foreground/40 decoration-dotted underline-offset-4 tabular-nums">
          {fdate(value)}
        </span>
      }
      onCommit={(raw) => {
        if (!isDate(raw)) return 'Neplatné datum.';
        if (raw !== value) onSave(raw);
        return null;
      }}
    />
  );
}

/** A fresh mortgage to start from: you then overwrite the numbers with your own. */
const starter = (today: Date): Mortgage => {
  const first = addMonths(isoDay(new Date(today.getFullYear(), today.getMonth(), 15)), 1);
  return {
    principal: 5_000_000,
    firstPayment: first,
    termMonths: 360,
    rates: [{ from: first, rate: 0.0489 }],
    extras: [],
    afterExtra: 'payment',
  };
};

function MortgagePage() {
  const mortgage = useMortgage();
  const save = useSaveMortgage();
  const today = useToday();
  return (
    <div>
      <PageHeader title="Hypotéka" />
      {mortgage ? (
        <MortgageView m={mortgage} />
      ) : (
        <Empty title="Zatím žádná hypotéka">
          Zadej výši úvěru, sazbu a dobu splácení. Úmor, úrok i zůstatek se dopočítají.
          <div className="mt-3">
            <Button size="sm" onClick={() => save.mutate(starter(today))}>
              <Plus /> Založit hypotéku
            </Button>
          </div>
        </Empty>
      )}
    </div>
  );
}

function MortgageView({ m }: { m: Mortgage }) {
  const save = useSaveMortgage();
  const del = useDeleteMortgage();
  // like Majetek: a past year shows the mortgage as it stood at its end (31. 12.)
  const year = useYear();
  const realToday = useToday();
  const today = useMemo(() => mortgageAsOf(year, realToday), [year, realToday]);
  const closed = today !== realToday;
  const nowIso = isoDay(today);
  const s = useMemo(() => mortgageStatus(m, today), [m, today]);
  const years = useMemo(() => mortgageByYear(s.rows), [s.rows]);
  const plainYears = useMemo(() => mortgageByYear(mortgageSchedule(m, { withExtras: false })), [m]);
  const [open, setOpen] = useState<number | null>(null);
  const free = useMemo(() => nextFreeExtra(m, today), [m, today]);
  const txs = useMortgagePayments();
  const check = useMemo(() => checkPayments(s.rows, txs, today, m.extras), [s.rows, txs, today, m.extras]);
  // With the expense check on: regular payments really paid (expenses) plus the extra payments; úmor is
  // that of the payments matched as paid plus the extras, the rest is interest (incl. interest paid
  // before the first regular payment). Without it, the schedule.
  const paid = m.paymentCategory ? check.paidAmount + s.extrasPaid : s.paidTotal;
  const paidPrincipal = m.paymentCategory ? check.paidPrincipal + s.extrasPaid : s.principalPaid;
  const checkOf = useMemo(() => new Map(check.checks.map((c) => [c.date, c])), [check]);
  const { categories } = useFinance(year);
  const catOptions = useMemo(() => {
    const exp = categories.filter((c) => c.kind === 'expense');
    const name = (id: string | null) => exp.find((c) => c.id === id)?.name ?? '';
    return exp.map((c) => ({ parent: name(c.parentId), name: c.name }));
  }, [categories]);

  const patch = (p: Partial<Mortgage>) => save.mutate({ ...m, ...p });
  const patchRate = (i: number, p: Partial<MortgageRate>) =>
    patch({
      rates: m.rates
        .map((r, j) => (j === i ? { ...r, ...p } : r))
        .toSorted((a, b) => a.from.localeCompare(b.from)),
    });
  const patchExtra = (id: string, p: Partial<MortgageExtra>) =>
    patch({ extras: m.extras.map((e) => (e.id === id ? { ...e, ...p } : e)) });

  const barRows = useMemo<SeriesRow[]>(
    () =>
      years.flatMap((y) => [
        { x: String(y.year), series: 'Úmor', value: k(y.principal) },
        { x: String(y.year), series: 'Úrok', value: k(y.interest) },
        { x: String(y.year), series: 'Mimořádné', value: k(y.extra) },
      ]),
    [years],
  );
  const hasExtras = m.extras.some((e) => e.amount > 0);
  const lineRows = useMemo<SeriesRow[]>(() => {
    const start = Number(m.firstPayment.slice(0, 4));
    const rows: SeriesRow[] = [{ x: String(start - 1), series: 'Zůstatek', value: k(m.principal) }];
    if (hasExtras) rows.push({ x: String(start - 1), series: 'Bez mimořádných', value: k(m.principal) });
    for (const y of plainYears) {
      const actual = years.find((a) => a.year === y.year);
      rows.push({ x: String(y.year), series: 'Zůstatek', value: actual ? k(actual.balance) : Number.NaN });
      if (hasExtras) rows.push({ x: String(y.year), series: 'Bez mimořádných', value: k(y.balance) });
    }
    return rows;
  }, [years, plainYears, m.firstPayment, m.principal, hasExtras]);
  const thisYear = String(today.getFullYear());
  // the balance on the shown day (today, or 31. 12. of a past year), placed at its year
  const todayMarker = lineRows.some((r) => r.x === thisYear)
    ? { x: thisYear, value: k(s.balance) }
    : undefined;

  const extras = m.extras.toSorted((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const lineSeries = hasExtras ? ['Zůstatek', 'Bez mimořádných'] : ['Zůstatek'];

  return (
    <TooltipPrimitive.Provider delayDuration={100}>
      <div className="space-y-2.5">
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <Tile
            label="Zbývá doplatit"
            value={fczk(s.balance)}
            sub={`${fpct(s.principalPaid / m.principal)} splaceno z ${fczk(m.principal)}`}
          />
          <Tile
            label="Už zaplaceno"
            value={fczk(paid)}
            sub={`úmor ${fczk(paidPrincipal)} · úrok ${fczk(paid - paidPrincipal)}`}
          />
          <Tile
            label={s.next ? `Příští splátka · ${fdate(s.next.date)}` : 'Příští splátka'}
            value={s.next ? fczk(s.next.payment) : 'splaceno'}
            sub={s.next ? `úmor ${fczk(s.next.principal)} · úrok ${fczk(s.next.interest)}` : undefined}
          />
          <Tile label="Úroková sazba" value={frate(s.rate)} sub={`úroky celkem ${fczk(s.interestTotal)}`} />
        </div>

        <div className="grid gap-2.5 lg:grid-cols-2">
          <ChartBox title="Úmor a úrok po letech · tis. Kč" legend={['Úmor', 'Úrok', 'Mimořádné']}>
            <GroupedBars
              rows={barRows}
              series={['Úmor', 'Úrok', 'Mimořádné']}
              label="Úmor a úrok po letech"
              height={260}
              stacked
            />
          </ChartBox>
          <ChartBox title="Zůstatek úvěru · tis. Kč" legend={lineSeries}>
            <Lines
              rows={lineRows}
              series={lineSeries}
              label="Zůstatek úvěru"
              height={260}
              markers={
                todayMarker
                  ? [{ x: todayMarker.x, value: todayMarker.value, label: closed ? '31. 12.' : 'teď' }]
                  : undefined
              }
              diff={hasExtras ? { label: 'Rozdíl', of: ['Zůstatek', 'Bez mimořádných'] } : undefined}
            />
          </ChartBox>
        </div>

        <SmallKpis
          cells={[
            {
              label: 'Splátek za sebou',
              value: `${s.paymentsMade} z ${s.paymentsTotal}`,
              sub: !m.paymentCategory
                ? 'výdaje se nekontrolují'
                : check.problems.length
                  ? check.problems.length > 2
                    ? `chybí ${check.problems.length} splátek, od ${fdate(check.problems[0]!.date)}`
                    : `chybí: ${check.problems.map((c) => fdate(c.date)).join(', ')}`
                  : check.dueCount
                    ? 'vše zaplaceno'
                    : 'zatím nic splatného',
              // only a missing payment stands out; all paid is the normal state
              tone: m.paymentCategory && check.problems.length ? 'bad' : 'neutral',
            },
            closed
              ? null
              : {
                  label: 'Mimořádná splátka',
                  value:
                    free.days === 0
                      ? 'dnes!'
                      : `za ${free.days} ${free.days === 1 ? 'den' : free.days < 5 ? 'dny' : 'dní'}`,
                  sub: fdate(free.askBy),
                  // close to the deadline: act now
                  tone: free.days <= 14 ? 'bad' : 'neutral',
                },
            {
              label: 'Konec splácení',
              value: s.endDate ? fdate(s.endDate) : '—',
              sub: s.paymentsLeft > 0 ? `ještě ${monthsText(s.paymentsLeft)}` : 'hotovo',
            },
            { label: 'Zbývá zaplatit úroky', value: fczk(s.interestLeft) },
            { label: 'Mimořádně zaplaceno', value: fczk(s.extrasPaid) },
            hasExtras
              ? {
                  label: 'Ušetřeno na úrocích',
                  value: fczk(s.interestSaved),
                  tone: s.interestSaved > 0 ? 'good' : 'neutral',
                }
              : null,
            hasExtras && s.monthsSaved > 0
              ? { label: 'Splatím dřív o', value: monthsText(s.monthsSaved), tone: 'good' }
              : null,
          ]}
        />

        <div className="grid items-start gap-2.5 lg:grid-cols-[2fr_1fr]">
          <Panel title="Splátkový kalendář" aside="klikni na rok pro měsíce">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th className="py-1.5 text-left font-medium">Rok</th>
                  <th className="num py-1.5 font-medium">Úmor</th>
                  <th className="num py-1.5 font-medium">Úrok</th>
                  <th className="num py-1.5 font-medium">Mimořádné</th>
                  <th className="num py-1.5 font-medium">Zaplaceno</th>
                  <th className="num py-1.5 font-medium">Zůstatek</th>
                </tr>
              </thead>
              <tbody>
                {years.map((y) => {
                  const isOpen = open === y.year;
                  const current = String(y.year) === thisYear;
                  const past = y.year < today.getFullYear();
                  const months = isOpen ? s.rows.filter((r) => r.date.startsWith(`${y.year}-`)) : [];
                  const yearProblems = m.paymentCategory
                    ? check.problems.filter((c) => c.date.startsWith(`${y.year}-`)).length
                    : 0;
                  return (
                    <Fragment key={y.year}>
                      <tr
                        onClick={() => setOpen(isOpen ? null : y.year)}
                        className={`cursor-pointer border-b border-separator/60 transition-colors hover:bg-raised/40 ${current ? 'bg-raised/50 font-semibold' : ''} ${past ? 'text-muted-foreground' : ''}`}
                      >
                        <td className="py-1.5">
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            aria-label={`${y.year}: ${isOpen ? 'skrýt' : 'ukázat'} měsíce`}
                            className="inline-flex items-center gap-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-blue"
                          >
                            <ChevronRight
                              className={`size-3.5 transition-transform ${isOpen ? 'rotate-90' : ''}`}
                            />
                            {y.year}
                            {y.payments < 12 && (
                              <span className="text-xs font-normal text-muted-foreground">
                                ({y.payments} spl.)
                              </span>
                            )}
                            {yearProblems > 0 && (
                              <span
                                className="rounded-full bg-red/15 px-1.5 text-[11px] font-medium text-red"
                                title="Splátky, které ve výdajích chybí"
                              >
                                {yearProblems} chybí
                              </span>
                            )}
                          </button>
                        </td>
                        <td className="num py-1.5">{fczk(y.principal)}</td>
                        <td className="num py-1.5">{fczk(y.interest)}</td>
                        <td className="num py-1.5">{y.extra ? fczk(y.extra) : ''}</td>
                        <td className="num py-1.5">{fczk(y.principal + y.interest + y.extra)}</td>
                        <td className="num py-1.5">{fczk(y.balance)}</td>
                      </tr>
                      {months.map((r) =>
                        r.kind === 'extra' ? (
                          <tr
                            key={`x-${r.date}-${r.extra}`}
                            className={`border-b border-separator/30 text-xs ${r.date <= nowIso ? 'text-muted-foreground' : ''}`}
                          >
                            <td className="py-1 pl-5">
                              <span className="mr-1.5 inline-flex w-2 align-middle">
                                <span
                                  className="inline-block size-2 rounded-full"
                                  style={{ background: 'var(--ts-chart-3)' }}
                                />
                              </span>
                              Mimořádná splátka{' '}
                              <span className="text-muted-foreground">· {fdate(r.date)}</span>
                            </td>
                            <td className="num py-1" />
                            <td className="num py-1" />
                            <td className="num py-1">{fczk(r.extra)}</td>
                            <td className="num py-1">{fczk(r.extra)}</td>
                            <td className="num py-1">{fczk(r.balance)}</td>
                          </tr>
                        ) : (
                          <tr
                            key={r.date}
                            className={`border-b border-separator/30 text-xs ${r.date <= nowIso ? 'text-muted-foreground' : ''}`}
                          >
                            <td className="py-1 pl-5">
                              <span className="mr-1.5 inline-flex w-2 align-middle">
                                {m.paymentCategory && <PaymentDot c={checkOf.get(r.date)} />}
                              </span>
                              {MONTHS[Number(r.date.slice(5, 7)) - 1]}{' '}
                              <span className="text-muted-foreground">· {frate(r.rate)}</span>
                            </td>
                            <td className="num py-1">{fczk(r.principal)}</td>
                            <td className="num py-1">{fczk(r.interest)}</td>
                            <td className="num py-1">{r.extra ? fczk(r.extra) : ''}</td>
                            <td className="num py-1">{fczk(r.payment + r.extra)}</td>
                            <td className="num py-1">{fczk(r.balance)}</td>
                          </tr>
                        ),
                      )}
                    </Fragment>
                  );
                })}
                <tr className="border-t-2 border-separator font-bold">
                  <td className="py-2.5">Celkem</td>
                  <td className="num py-2.5">
                    {fczk(m.principal - s.rows.reduce((a, r) => a + r.extra, 0))}
                  </td>
                  <td className="num py-2.5">{fczk(s.interestTotal)}</td>
                  <td className="num py-2.5">{fczk(s.rows.reduce((a, r) => a + r.extra, 0))}</td>
                  <td className="num py-2.5">{fczk(m.principal + s.interestTotal)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </Panel>

          <div className="space-y-2.5">
            <Panel title="Parametry">
              <ParamRow label="Výše úvěru">
                <EditableNumber
                  label="Výše úvěru"
                  value={m.principal}
                  format={fczk}
                  onSave={(n) => n > 0 && patch({ principal: n })}
                />
              </ParamRow>
              <ParamRow label="Datum smlouvy">
                <DateField
                  label="Datum smlouvy"
                  value={m.contractDate ?? m.firstPayment}
                  onSave={(contractDate) => patch({ contractDate })}
                />
              </ParamRow>
              <ParamRow label="První splátka">
                <DateField
                  label="První splátka"
                  value={m.firstPayment}
                  onSave={(firstPayment) => patch({ firstPayment })}
                />
              </ParamRow>
              <ParamRow label="Doba splácení">
                <EditableNumber
                  label="Doba splácení v letech"
                  value={m.termMonths / 12}
                  format={(n) => `${p2.format(n)} let`}
                  onSave={(n) => {
                    if (n > 0 && n <= 50) patch({ termMonths: Math.round(n * 12) });
                    else toast.error('Doba splácení musí být 0–50 let.');
                  }}
                />
              </ParamRow>
              <ParamRow label="Po mimořádné splátce">
                <select
                  aria-label="Po mimořádné splátce"
                  value={m.afterExtra}
                  onChange={(e) => patch({ afterExtra: e.target.value as Mortgage['afterExtra'] })}
                  className="-mr-1 cursor-pointer rounded-md bg-transparent px-1 py-0.5 text-right outline-none hover:bg-raised focus-visible:ring-2 focus-visible:ring-blue [color-scheme:dark]"
                >
                  <option value="payment">nižší splátka</option>
                  <option value="term">kratší doba</option>
                </select>
              </ParamRow>
            </Panel>

            <Panel
              title="Kontrola s výdaji"
              aside={m.paymentCategory ? `zaplaceno ${fczk(check.paidAmount)}` : undefined}
            >
              <ParamRow label="Kategorie splátek">
                <select
                  aria-label="Kategorie splátek"
                  value={catKey(m.paymentCategory)}
                  onChange={(e) => {
                    const o = catOptions.find((c) => catKey(c) === e.target.value);
                    patch({ paymentCategory: o });
                  }}
                  className="-mr-1 max-w-48 cursor-pointer truncate rounded-md bg-transparent px-1 py-0.5 text-right outline-none hover:bg-raised focus-visible:ring-2 focus-visible:ring-blue [color-scheme:dark]"
                >
                  <option value="">— nekontrolovat —</option>
                  {m.paymentCategory && !catOptions.some((c) => catKey(c) === catKey(m.paymentCategory)) && (
                    <option value={catKey(m.paymentCategory)}>
                      {[m.paymentCategory.parent, m.paymentCategory.name].filter(Boolean).join(' › ')}
                    </option>
                  )}
                  {catOptions.map((c) => (
                    <option key={catKey(c)} value={catKey(c)}>
                      {[c.parent, c.name].filter(Boolean).join(' › ')}
                    </option>
                  ))}
                </select>
              </ParamRow>
              {m.paymentCategory &&
                check.checks
                  .filter((c) => c.date <= nowIso || c.state === 'paid')
                  .slice(-6)
                  .toReversed()
                  .map((c) => (
                    <div
                      key={c.date}
                      className="flex items-center justify-between gap-3 border-b border-separator/60 py-1.5 text-sm"
                    >
                      <span className="flex items-center gap-2">
                        <PaymentDot c={c} />
                        {fdate(c.date)}
                        <span className="text-xs text-muted-foreground">{STATE_TEXT[c.state]}</span>
                      </span>
                      <span
                        className={`tabular-nums ${c.state === 'missing' || c.state === 'partial' ? 'text-red' : ''}`}
                      >
                        {c.paid ? fczk(c.paid) : '—'}
                        <span className="text-xs text-muted-foreground"> / {fczk(c.due)}</span>
                      </span>
                    </div>
                  ))}
              {m.paymentCategory && check.dueCount === 0 && !check.checks.some((c) => c.state === 'paid') && (
                <p className="py-1.5 text-sm text-muted-foreground">Zatím žádná splátka není splatná.</p>
              )}
              {m.paymentCategory && check.other.length > 0 && (
                <div className="pt-2 pb-1">
                  <p className="text-xs text-muted-foreground">
                    Mimo splátkový kalendář (např. úroky před první splátkou):
                  </p>
                  {check.other.map((t) => (
                    <div
                      key={t.id}
                      className="flex justify-between gap-3 py-0.5 text-xs text-muted-foreground"
                    >
                      <span className="truncate">
                        {fdate(t.date)} · {t.description}
                      </span>
                      <span className="tabular-nums">{fczk(t.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="Úroková sazba" aside="nová sazba = refixace">
              {m.rates.map((r, i) => (
                <div
                  key={`${r.from}-${i}`}
                  className="group flex items-center justify-between gap-3 border-b border-separator/60 py-1.5 text-sm"
                >
                  <span className="flex items-center gap-1">
                    <span className="text-muted-foreground">od</span>
                    <DateField label="Sazba od" value={r.from} onSave={(from) => patchRate(i, { from })} />
                    {m.rates.length > 1 && (
                      <RemoveButton
                        label={`sazbu od ${fdate(r.from)}`}
                        onClick={() =>
                          confirm(`Smazat sazbu od ${fdate(r.from)}?`) &&
                          patch({ rates: m.rates.filter((_, j) => j !== i) })
                        }
                      />
                    )}
                  </span>
                  <span className="font-medium">
                    <EditableNumber
                      label={`Sazba od ${fdate(r.from)} v %`}
                      value={r.rate * 100}
                      format={(n) => `${p2.format(n)} %`}
                      onSave={(n) => n >= 0 && patchRate(i, { rate: n / 100 })}
                    />
                  </span>
                </div>
              ))}
              <AddRow
                onClick={() => {
                  const last = m.rates.at(-1);
                  const from = s.next?.date ?? nowIso;
                  patch({
                    rates: [
                      ...m.rates,
                      {
                        from: last && last.from >= from ? addMonths(last.from, 12) : from,
                        rate: last?.rate ?? 0,
                      },
                    ],
                  });
                }}
              >
                Nová sazba
              </AddRow>
            </Panel>

            <Panel
              title="Mimořádné splátky"
              aside={extras.length ? fczk(extras.reduce((a, e) => a + e.amount, 0)) : undefined}
            >
              {extras.map((e) => (
                <div
                  key={e.id}
                  className="group flex items-center justify-between gap-3 border-b border-separator/60 py-1.5 text-sm"
                >
                  <span className="flex min-w-0 items-center gap-1">
                    <DateField
                      label="Datum mimořádné splátky"
                      value={e.date}
                      onSave={(date) => patchExtra(e.id, { date })}
                    />
                    <InlineField
                      type="text"
                      tabbable
                      label="Poznámka"
                      value={e.note}
                      display={<span className="truncate text-muted-foreground">{e.note || 'poznámka'}</span>}
                      onCommit={(raw) => {
                        if (raw.trim() !== e.note) patchExtra(e.id, { note: raw.trim() });
                        return null;
                      }}
                    />
                    <RemoveButton
                      label={`mimořádnou splátku z ${fdate(e.date)}`}
                      onClick={() =>
                        confirm(`Smazat mimořádnou splátku z ${fdate(e.date)}?`) &&
                        patch({ extras: m.extras.filter((x) => x.id !== e.id) })
                      }
                    />
                  </span>
                  <span className={`shrink-0 font-medium ${e.date > nowIso ? 'text-muted-foreground' : ''}`}>
                    <EditableNumber
                      label={`Částka ${fdate(e.date)}`}
                      value={e.amount}
                      format={fczk}
                      onSave={(n) => n >= 0 && patchExtra(e.id, { amount: n })}
                    />
                  </span>
                </div>
              ))}
              {extras.length === 0 && (
                <p className="py-1.5 text-sm text-muted-foreground">
                  Zatím žádné. Budoucí splátky můžeš zadat jako plán.
                </p>
              )}
              <AddRow
                onClick={() =>
                  patch({
                    extras: [
                      ...m.extras,
                      { id: crypto.randomUUID(), date: nowIso, amount: 100_000, note: '' },
                    ],
                  })
                }
              />
            </Panel>

            <div className="flex justify-end">
              <Button
                variant="ghost"
                size="sm"
                className="hover:text-red"
                onClick={() => confirm('Smazat celou hypotéku?') && del.mutate()}
              >
                <Trash2 /> Smazat hypotéku
              </Button>
            </div>
          </div>
        </div>
        <p className="px-1 text-[11px] text-muted-foreground">
          Částky v Kč, grafy v tisících Kč. Splátky jsou vypočítané z parametrů (anuita); tečky v kalendáři
          ukazují, co je opravdu zaplacené podle výdajů.
        </p>
      </div>
    </TooltipPrimitive.Provider>
  );
}
