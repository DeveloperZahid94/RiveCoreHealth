/**
 * Money (rule F-1): decimal strings on the wire, integer minor units in TypeScript,
 * never floating point. The server is authoritative; the web app only previews.
 * Two decimal places, matching NUMERIC(12,2).
 */

/** "-1250.5" -> -125050. Throws on malformed input. */
export function toMinor(amount: string): number {
  const m = /^(-?)(\d{1,10})(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!m) throw new Error(`Invalid money amount: ${amount}`);
  const minor = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return m[1] && minor ? -minor : minor;
}

/** -125050 -> "-1250.50" */
export function fromMinor(minor: number): string {
  if (!Number.isSafeInteger(minor)) throw new Error(`Invalid minor amount: ${minor}`);
  const abs = Math.abs(minor);
  return `${minor < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Always with currency and two decimals, so columns line up. */
export function formatMoney(amount: string, currency: string, locale = 'en'): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(toMinor(amount) / 100);
}
