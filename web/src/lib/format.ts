const k1 = new Intl.NumberFormat('cs-CZ', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const k0 = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 0 });
const p1 = new Intl.NumberFormat('cs-CZ', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
const czk = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 });
const q1 = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 1 });
const q4 = new Intl.NumberFormat('cs-CZ', { maximumSignificantDigits: 2 });
const dateFmt = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });

export const DASH = '—';
const ok = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n);

/** thousands of CZK, 1 decimal */
export const fk = (n: number | undefined) => (ok(n) ? k1.format(n) : DASH);
/** thousands of CZK, no decimals */
export const fk0 = (n: number | undefined) => (ok(n) ? k0.format(n) : DASH);
export const fpct = (n: number | undefined) => (ok(n) ? p1.format(n) : DASH);
export const fczk = (n: number | undefined) => (ok(n) ? czk.format(n) : DASH);
/** A number of shares: one decimal; a fractional lot too small for it (0,03) keeps two digits rather than "0". */
export const fqty = (n: number | undefined) => {
  if (!ok(n)) return DASH;
  const s = q1.format(n);
  return n !== 0 && showsZero(s) ? q4.format(n) : s;
};
export const fdate = (iso: string) => dateFmt.format(new Date(`${iso}T00:00:00`));
/** A formatted number that is zero as shown ("0 Kč", "-0,0 %", "0,00 US$"): no change, whatever was rounded away. */
export const showsZero = (s: string) => !/[1-9]/.test(s);
/** "+" before a positive number; one that shows as zero gets no sign (not "+0 Kč", not "-0 Kč"). */
export const signed = (s: string, n: number) =>
  showsZero(s) ? s.replace(/^[-−]/, '') : ok(n) && n > 0 ? `+${s}` : s;

const moneyFmt = new Map<string, Intl.NumberFormat>();
/** An amount in its own currency, e.g. "293,68 US$", "4 300 €"; plain number when the currency is unknown. */
export const fmoney = (n: number | undefined, currency: string, digits = 2) => {
  if (!ok(n)) return DASH;
  if (!/^[A-Z]{3}$/.test(currency)) return k1.format(n);
  const key = `${currency}|${digits}`;
  let f = moneyFmt.get(key);
  if (!f) {
    f = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits });
    moneyFmt.set(key, f);
  }
  return f.format(n);
};
