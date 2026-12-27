import { fromMinor, toMinor } from './money';

/**
 * The preview of an invoice while it is typed. The database calculates the real one (F-2) with the
 * same steps: a test sends random invoices to both. Whole numbers only: amounts in cents,
 * quantities and rates in hundredths.
 */
export interface DraftLine { quantity: string; unitPrice: string | null; discount: string; taxRate: string }
export interface LineAmounts { gross: number; discount: number; net: number; tax: number; total: number }

const NOTHING: LineAmounts = { gross: 0, discount: 0, net: 0, tax: 0, total: 0 };
/** a * b / c, rounded half up, for numbers whose product may be larger than a safe integer. */
const share = (a: number, b: number, c: number) => Number((2n * BigInt(a) * BigInt(b) + BigInt(c)) / (2n * BigInt(c)));

/** Zero for whatever is still being typed. */
export function lineAmounts(line: DraftLine, taxesIncluded: boolean): LineAmounts {
  try {
    const gross = share(toMinor(line.quantity), toMinor(line.unitPrice || '0'), 100);
    const off = line.discount.trim() || '0';
    const discount = Math.min(gross, off.endsWith('%') ? share(gross, toMinor(off.slice(0, -1)), 10_000) : toMinor(off));
    const rate = toMinor(line.taxRate), base = gross - discount;
    const net = taxesIncluded ? share(base, 10_000, 10_000 + rate) : base;
    const tax = taxesIncluded ? base - net : share(base, rate, 10_000);
    return { gross, discount, net, tax, total: net + tax };
  } catch {
    return NOTHING;
  }
}

export function invoiceTotals(lines: LineAmounts[]): Record<keyof LineAmounts, string> {
  const sum = (key: keyof LineAmounts) => fromMinor(lines.reduce((all, l) => all + l[key], 0));
  return { gross: sum('gross'), discount: sum('discount'), net: sum('net'), tax: sum('tax'), total: sum('total') };
}

/** Shares an amount over invoices, the oldest first. Whatever is too much stays out. */
export function allocate(amount: string, open: { id: string; due: string }[]): { invoiceId: string; amount: string }[] {
  let left = toMinor(amount);
  return open.flatMap(({ id, due }) => {
    const part = Math.min(left, toMinor(due));
    if (part <= 0) return [];
    left -= part;
    return [{ invoiceId: id, amount: fromMinor(part) }];
  });
}
