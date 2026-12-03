const k1 = new Intl.NumberFormat('cs-CZ', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const k0 = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 0 });
const p1 = new Intl.NumberFormat('cs-CZ', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
const czk = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 });
const dateFmt = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });

export const DASH = '—';
const ok = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n);

/** thousands of CZK, 1 decimal */
export const fk = (n: number | undefined) => (ok(n) ? k1.format(n) : DASH);
/** thousands of CZK, no decimals */
export const fk0 = (n: number | undefined) => (ok(n) ? k0.format(n) : DASH);
export const fpct = (n: number | undefined) => (ok(n) ? p1.format(n) : DASH);
export const fczk = (n: number | undefined) => (ok(n) ? czk.format(n) : DASH);
export const fdate = (iso: string) => dateFmt.format(new Date(`${iso}T00:00:00`));
export const signed = (s: string, n: number) => (ok(n) && n > 0 ? `+${s}` : s);
