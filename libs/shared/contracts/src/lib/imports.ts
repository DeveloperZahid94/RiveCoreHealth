import { z } from 'zod';
import { ageOn, IMPORT_KINDS, type ImportKind, MAX_IMPORT_ROWS } from '@rivecore/domain';
import { itemInputSchema, receiptInputSchema } from './inventory';
import { patientInputSchema } from './patient';
import { serviceInputSchema } from './setup';
import { supplierInputSchema } from './inventory';

/** Bringing a clinic in (CS-10, docs 10.6). A cell is text; the server turns a row into what the screens send. */
export const importInputSchema = z.object({
  kind: z.enum(IMPORT_KINDS),
  /** The branch, or the stock location; null for lists of the whole clinic. */
  placeId: z.uuid().nullable(),
  file: z.string().trim().min(1).transform((s) => s.slice(0, 120)),
  /** Also rows that look as if they are there already. */
  duplicates: z.boolean(),
  /** Null: only a review. */
  key: z.uuid().nullable(),
  rows: z.array(z.object({ n: z.number().int().positive(), cells: z.record(z.string().max(40), z.string().max(1000)) })).min(1).max(MAX_IMPORT_ROWS),
});
export type ImportInput = z.input<typeof importInputSchema>;
export const importResultSchema = z.object({
  id: z.uuid().nullable(), ready: z.number().int(),
  problems: z.array(z.object({ row: z.number().int(), /** The column, when only one is wrong. */ field: z.string().nullable(), code: z.string() })),
});
export type ImportResult = z.infer<typeof importResultSchema>;
export const importBatchSchema = z.object({
  id: z.uuid(), kind: z.enum(IMPORT_KINDS), file: z.string(), rows: z.number().int(), undone: z.number().int(), at: z.string(), undoneAt: z.string().nullable(), by: z.string(),
});
export type ImportBatch = z.infer<typeof importBatchSchema>;
export const importUndoSchema = z.object({ undone: z.number().int(), kept: z.number().int() });
export type ImportUndo = z.infer<typeof importUndoSchema>;

type Cells = Record<string, string>;
const stockLine = receiptInputSchema.shape.lines.element;
/** The problem is named by our column, not by the field of the screen. */
const COLUMN: Record<string, string> = { durationMin: 'minutes', portalBookable: 'online', expiresOn: 'expires', mrn: 'number', identifiers: 'nationalId', contacts: 'contactPhone', unitPrice: 'amount' };
const yes = (v: string | undefined, none: boolean | null) => (v ? (v === 'yes' ? true : v === 'no' ? false : v) : none);
const number = (v: string | undefined, none: number) => (v ? Number(v) : none);
const mrn = z.string().trim().min(1).max(30).regex(/^\S+( \S+)*$/);
/** Of prices with a third decimal: a tablet can cost 0.125. */
const cost = z.string().regex(/^\d{1,8}(\.\d{1,4})?$/);

/** One row as the database function takes it, or the column that is wrong. `today`: ages are counted from it. */
export function importRow(kind: ImportKind, cells: Cells, today: string): { ok: true; x: unknown } | { ok: false; field: string | null } {
  const c = (key: string) => cells[key] || null;
  const wrong = (field: string) => ({ ok: false as const, field });
  let made: { success: true; data: object } | { success: false; error: z.ZodError };
  if (kind === 'patients') {
    const age = c('age');
    if (!c('birthDate') && !(age && /^\d{1,3}$/.test(age) && Number(age) <= 130)) return wrong(age ? 'age' : 'birthDate');
    const birthDate = c('birthDate') ?? `${Number(today.slice(0, 4)) - Number(age)}-01-01`;
    if (!z.iso.date().safeParse(birthDate).success || birthDate > today || ageOn(birthDate, today).value > 140) return wrong(c('birthDate') ? 'birthDate' : 'age');
    made = patientInputSchema.extend({ mrn: mrn.nullable() }).safeParse({
      mrn: c('number'), fullName: c('fullName') ?? '', sex: c('sex') ?? 'unknown', birthDate, birthEstimated: !c('birthDate'), phone: c('phone') ?? '', email: c('email'), address: c('address'),
      identifiers: c('nationalId') ? [{ kind: 'national_id', value: c('nationalId') }] : [],
      contacts: c('contactName') ? [{ fullName: c('contactName'), relation: c('contactRelation') ?? 'Contact', phone: c('contactPhone'), guardian: false }] : [],
    });
  } else if (kind === 'suppliers') made = supplierInputSchema.safeParse({ name: c('name') ?? '', contact: c('contact'), phone: c('phone'), email: c('email'), address: c('address') });
  else if (kind === 'services') {
    made = serviceInputSchema.extend({ tax: z.string().nullable() }).safeParse({ name: c('name') ?? '', category: c('category') ?? 'General', durationMin: number(cells['minutes'], 15), price: c('price'), taxRateId: null, tax: c('tax'), portalBookable: yes(cells['online'], false) });
  } else if (kind === 'items') {
    made = itemInputSchema.extend({ tax: z.string().nullable(), prescriptionOnly: z.boolean().nullable() }).safeParse({
      kind: c('kind') ?? 'medicine', name: c('name') ?? '', genericName: c('genericName'), strength: c('strength'), form: c('form'), prescriptionOnly: yes(cells['prescriptionOnly'], null), controlled: yes(cells['controlled'], false),
      category: c('category'), unit: c('unit') ?? 'piece', packSize: number(cells['packSize'], 1), barcode: c('barcode'), price: c('price'), tax: c('tax'), reorderLevel: c('reorderLevel'),
    });
  } else if (kind === 'stock') {
    made = stockLine.pick({ quantity: true, number: true, expiresOn: true, price: true }).extend({ item: z.string().max(160).min(1), strength: z.string().nullable(), form: z.string().nullable(), unitCost: cost.nullable() })
      .safeParse({ item: c('item') ?? '', strength: c('strength'), form: c('form'), number: c('batch'), expiresOn: c('expires'), quantity: c('quantity') ?? '', unitCost: c('unitCost'), price: c('price') });
  } else made = z.object({ mrn, amount: z.string().regex(/^(?!0+(\.0+)?$)\d{1,8}(\.\d{1,2})?$/), note: z.string().max(150).nullable() }).safeParse({ mrn: c('number') ?? '', amount: c('amount') ?? '', note: c('note') });
  if (made.success) return { ok: true, x: made.data };
  const at = String(made.error.issues[0].path[0] ?? '');
  return wrong(kind === 'stock' && at === 'number' ? 'batch' : COLUMN[at] ?? at);
}
