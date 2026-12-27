import { isCalendarDate } from './dates';

/** Files that a clinic brings from its old system (CS-10, docs 10.6): read in the browser, checked again by the server. */

export const IMPORT_KINDS = ['patients', 'suppliers', 'services', 'items', 'stock', 'balances'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export type CellType = 'text' | 'date' | 'number' | 'yes' | 'sex' | 'itemKind';
export interface ImportColumn {
  key: string;
  /** The heading in our template. */
  heading: string;
  type: CellType;
  required?: true;
  /** Other headings that mean the same. */
  also?: string[];
  example: string;
}
const col = (key: string, heading: string, example: string, more: Partial<ImportColumn> = {}): ImportColumn => ({ key, heading, example, type: 'text', ...more });

export const IMPORT_COLUMNS: Record<ImportKind, ImportColumn[]> = {
  patients: [
    col('number', 'Patient number', 'P-00012', { also: ['mrn', 'file number', 'file no', 'patient id', 'patient no', 'card number'] }),
    col('fullName', 'Full name', 'Maria Lopez', { required: true, also: ['name', 'patient name', 'patient'] }),
    col('sex', 'Sex', 'Female', { type: 'sex', also: ['gender'] }),
    col('birthDate', 'Date of birth', '1990-05-01', { type: 'date', also: ['birth date', 'birthday', 'dob', 'birthdate'] }),
    col('age', 'Age', '', { type: 'number', also: ['age in years', 'years'] }),
    col('phone', 'Phone', '+1 555 010 2030', { required: true, also: ['mobile', 'telephone', 'phone number', 'mobile number', 'contact number', 'cell'] }),
    col('email', 'Email', 'maria@example.com', { also: ['e-mail', 'email address', 'mail'] }),
    col('address', 'Address', '12 Hill Road', { also: ['street', 'home address'] }),
    col('nationalId', 'National ID', '', { also: ['id number', 'identity number', 'national id number', 'id card'] }),
    col('contactName', 'Contact name', 'Jo Lopez', { also: ['emergency contact', 'guardian', 'next of kin'] }),
    col('contactRelation', 'Contact relation', 'Son', { also: ['relation', 'relationship'] }),
    col('contactPhone', 'Contact phone', '+1 555 010 2031', { also: ['emergency phone', 'guardian phone'] }),
  ],
  suppliers: [
    col('name', 'Name', 'Med Supply', { required: true, also: ['supplier', 'supplier name', 'company', 'vendor'] }),
    col('contact', 'Contact person', 'Ana Reyes', { also: ['contact', 'contact name'] }),
    col('phone', 'Phone', '+1 555 010 4000', { also: ['telephone', 'mobile'] }),
    col('email', 'Email', 'orders@example.com', { also: ['e-mail', 'mail'] }),
    col('address', 'Address', '', {}),
  ],
  services: [
    col('name', 'Name', 'Consultation', { required: true, also: ['service', 'service name', 'procedure', 'treatment'] }),
    col('category', 'Category', 'General', { also: ['group', 'department'] }),
    col('minutes', 'Minutes', '20', { type: 'number', also: ['duration', 'length', 'time'] }),
    col('price', 'Price', '50.00', { type: 'number', also: ['fee', 'amount', 'rate', 'charge'] }),
    col('tax', 'Tax', '', { also: ['tax name', 'vat'] }),
    col('online', 'Bookable online', 'No', { type: 'yes', also: ['online'] }),
  ],
  items: [
    col('kind', 'Kind', 'Medicine', { type: 'itemKind', also: ['type', 'item type'] }),
    col('name', 'Name', 'Amoxil', { required: true, also: ['item', 'item name', 'product', 'medicine', 'brand', 'brand name'] }),
    col('genericName', 'Generic name', 'Amoxicillin', { also: ['generic', 'composition', 'salt'] }),
    col('strength', 'Strength', '500 mg', { also: ['dose', 'potency'] }),
    col('form', 'Form', 'Capsule', { also: ['dosage form'] }),
    col('unit', 'Unit', 'capsule', { also: ['unit of measure', 'uom'] }),
    col('packSize', 'Pack size', '10', { type: 'number', also: ['units per pack', 'pack'] }),
    col('category', 'Category', '', { also: ['group'] }),
    col('barcode', 'Barcode', '', { also: ['code', 'ean', 'bar code'] }),
    col('price', 'Price of one unit', '0.50', { type: 'number', also: ['price', 'sale price', 'selling price', 'mrp', 'unit price'] }),
    col('tax', 'Tax', '', { also: ['tax name', 'vat'] }),
    col('reorderLevel', 'Reorder level', '50', { type: 'number', also: ['minimum', 'min stock', 'minimum stock'] }),
    col('prescriptionOnly', 'Prescription only', 'Yes', { type: 'yes', also: ['rx', 'prescription'] }),
    col('controlled', 'Controlled', 'No', { type: 'yes', also: ['controlled drug', 'narcotic'] }),
  ],
  stock: [
    col('item', 'Item', 'Amoxil', { required: true, also: ['barcode', 'name', 'item name', 'product', 'medicine'] }),
    col('strength', 'Strength', '500 mg', {}),
    col('form', 'Form', 'Capsule', {}),
    col('batch', 'Batch number', 'AX-104', { also: ['batch', 'lot', 'lot number', 'batch no'] }),
    col('expires', 'Expiry date', '2028-01-31', { type: 'date', also: ['expiry', 'expires', 'exp date', 'exp', 'expiration date'] }),
    col('quantity', 'Quantity', '240', { type: 'number', required: true, also: ['qty', 'stock', 'in stock', 'on hand', 'balance'] }),
    col('unitCost', 'Cost of one unit', '0.12', { type: 'number', also: ['cost', 'unit cost', 'purchase price', 'cost price'] }),
    col('price', 'Price of one unit', '', { type: 'number', also: ['price', 'sale price', 'selling price', 'mrp'] }),
  ],
  balances: [
    col('number', 'Patient number', 'P-00012', { required: true, also: ['mrn', 'file number', 'file no', 'patient id', 'patient no'] }),
    col('amount', 'Amount owed', '120.50', { type: 'number', required: true, also: ['balance', 'amount', 'outstanding', 'due', 'amount due'] }),
    col('note', 'Note', 'Crown, May 2025', { also: ['details', 'description', 'remarks'] }),
  ],
};
export const MAX_IMPORT_ROWS = 5000;

/** The rows of a file from a spreadsheet: comma, semicolon or tab, quotes, any line end. Empty rows are left out, with their numbers kept. */
export function parseCsv(text: string): { row: number; cells: string[] }[] {
  const src = text.replace(/^\uFEFF/, ''), first = src.slice(0, (src + '\n').search(/[\r\n]/));
  const count = (c: string) => first.split(c).length;
  const comma = [',', ';', '\t'].reduce((a, b) => (count(b) > count(a) ? b : a));
  const rows: { row: number; cells: string[] }[] = [];
  let cells: string[] = [], cell = '', quoted = false, n = 1;
  const endRow = () => {
    cells.push(cell.trim());
    if (cells.some(Boolean)) rows.push({ row: n, cells });
    cells = []; cell = ''; n++;
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (c === comma) {
      cells.push(cell.trim());
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      endRow();
    } else cell += c;
  }
  if (cell || cells.length) endRow();
  return rows;
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Which column of the file belongs to which of ours, by its heading. */
export function matchColumns(kind: ImportKind, headings: string[]): Record<string, number> {
  const found = headings.map(plain), used = new Set<number>(), match: Record<string, number> = {};
  // Our own headings first, so that another meaning never takes their place.
  for (const names of [(c: ImportColumn) => [c.heading, c.key], (c: ImportColumn) => c.also ?? []])
    for (const c of IMPORT_COLUMNS[kind]) {
      if (c.key in match) continue;
      const at = found.findIndex((h, i) => !used.has(i) && names(c).some((name) => plain(name) === h));
      if (at < 0) continue;
      match[c.key] = at;
      used.add(at);
    }
  return match;
}

export const DATE_ORDERS = ['dmy', 'mdy', 'ymd'] as const;
export type DateOrder = (typeof DATE_ORDERS)[number];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** The order that all dates of a column allow; null when more than one does, and the person must say. */
export function dateOrder(values: string[]): DateOrder | null {
  const fits = DATE_ORDERS.filter((o) => values.every((v) => !/^\d/.test(v) || isCalendarDate(readDate(v, o))));
  return fits.length === 1 || (fits.length > 1 && values.every((v) => new Set(fits.map((o) => readDate(v, o))).size === 1)) ? fits[0] : null;
}
function readDate(value: string, order: DateOrder): string {
  const parts = value.replace(/[T ]\d{1,2}:\d{2}.*$/, '').split(/[\s./,-]+/).filter(Boolean);
  if (parts.length !== 3) return value;
  let y: string, m: string, d: string;
  const named = parts.findIndex((p) => /^[a-z]{3}/i.test(p));
  if (parts[0].length === 4) [y, m, d] = parts;
  else if (named === 0) [m, d, y] = parts;
  else if (named === 1 || order === 'dmy') [d, m, y] = parts;
  else if (order === 'mdy') [m, d, y] = parts;
  else return value;
  const month = /^\d+$/.test(m) ? Number(m) : MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1;
  // Two digits: a birthday or an expiry; more than ten years ahead is last century.
  const year = y.length === 2 ? Number(y) + (Number(y) > (new Date().getUTCFullYear() % 100) + 10 ? 1900 : 2000) : Number(y);
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${d.padStart(2, '0')}`;
  return isCalendarDate(iso) ? iso : value;
}
function readNumber(value: string): string {
  const v = value.replace(/^[^\d-]+|[^\d]+$/g, '').replace(/[\s'\u00A0]/g, '');
  const dot = v.lastIndexOf('.'), comma = v.lastIndexOf(',');
  // The last mark is the decimal one, unless it separates thousands: 1,234 or 1.234.567
  const mark = Math.max(dot, comma), sign = v[mark];
  const thousands = mark >= 0 && ((sign === ',' && dot < 0 && /^\d{1,3}(,\d{3})+$/.test(v)) || (sign === '.' && comma < 0 && /^\d{1,3}(\.\d{3}){2,}$/.test(v)));
  const n = mark < 0 || thousands ? v.replace(/[.,]/g, '') : `${v.slice(0, mark).replace(/[.,]/g, '')}.${v.slice(mark + 1)}`;
  return /^-?\d+(\.\d+)?$/.test(n) ? n.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : value;
}
const YES = ['yes', 'y', 'true', '1', 'x'], NO = ['no', 'n', 'false', '0'];
const SEX: Record<string, string> = { f: 'female', female: 'female', w: 'female', woman: 'female', girl: 'female', m: 'male', male: 'male', man: 'male', boy: 'male', other: 'other', o: 'other', unknown: 'unknown', u: 'unknown' };
const KIND: Record<string, string> = { medicine: 'medicine', drug: 'medicine', medication: 'medicine', consumable: 'consumable', consumables: 'consumable', material: 'material', 'dental material': 'material', retail: 'retail', product: 'retail' };

/** A cell as the server expects it. What cannot be understood stays as it was written, and the server names the row. */
export function readCell(type: CellType, raw: string, order: DateOrder): string {
  const value = raw.trim().replace(/^'(?=[=+\-@])/, ''), word = value.toLowerCase(); // the mark of our own files (toCsv)
  if (!value) return '';
  if (type === 'date') return readDate(value, order);
  if (type === 'number') return readNumber(value);
  if (type === 'yes') return YES.includes(word) ? 'yes' : NO.includes(word) ? 'no' : value;
  if (type === 'sex') return SEX[word] ?? value;
  if (type === 'itemKind') return KIND[word] ?? value;
  return value;
}
