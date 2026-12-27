import { z } from 'zod';
import { optionalText } from './clinic';
import { EXPENSE_CATEGORIES, INVOICE_STATUSES, PAYMENT_KINDS, REPORT_KINDS } from './codes';
import { patientLineSchema } from './patient';

/** Invoices, payments, expenses and financial reports (docs 1.7: BL-1 to BL-9, RP-3, RP-8). Amounts are decimal text (F-1). */

const version = z.number().int().positive();
const count = z.number().int();
const day = z.iso.date();
const text = z.string().nullable();
const money = z.string();
const reason = z.string().trim().min(1).max(300);
/** More than nothing. */
const amount = z.string().regex(/^(?!0+(\.0+)?$)\d{1,8}(\.\d{1,2})?$/, 'Enter an amount like 25 or 25.50');

// ---- What can be chosen
export const billingOptionsSchema = z.object({
  discountLimit: z.number(), taxesIncluded: z.boolean(),
  services: z.array(z.object({ id: z.uuid(), name: z.string(), price: text, taxRateId: z.uuid().nullable() })),
  taxes: z.array(z.object({ id: z.uuid(), name: z.string(), rate: z.string() })),
  methods: z.array(z.object({ id: z.uuid(), name: z.string(), kind: z.enum(PAYMENT_KINDS) })),
  practitioners: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export type BillingOptions = z.infer<typeof billingOptionsSchema>;

// ---- Invoices
export const invoiceItemInputSchema = z.object({
  /** From the price list: its name and tax are used, whatever is sent. */
  serviceId: z.uuid().nullable(), /** What was done in the visit: brings the tooth, and the price agreed in a plan. */ procedureId: z.uuid().nullable().default(null), name: z.string().trim().min(1).max(200),
  quantity: z.string().regex(/^(?!0+(\.0+)?$)\d{1,4}(\.\d{1,2})?$/, 'Enter a quantity'),
  unitPrice: z.union([z.literal('').transform(() => null), z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, 'Enter an amount like 25 or 25.50')]).nullable(),
  /** An amount off this line, or a percentage: "5.00" or "10%". */
  discount: z.string().regex(/^(\d{1,8}(\.\d{1,2})?|(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)%)$/, 'Enter an amount, or a percentage like 10%').default('0'),
  taxRateId: z.uuid().nullable(),
});
export type InvoiceItemInput = z.input<typeof invoiceItemInputSchema>;
const invoiceInput = z.object({ practitionerId: z.uuid().nullable().default(null), items: z.array(invoiceItemInputSchema).max(100), discountReason: optionalText(300), note: optionalText(300) });
export const invoiceCreateSchema = invoiceInput.extend({ branchId: z.uuid(), patientId: z.uuid() });
export const invoiceUpdateSchema = invoiceInput.extend({ version });
export type InvoiceInput = z.input<typeof invoiceInput>;
export const invoiceSavedSchema = z.object({ id: z.uuid(), version: count });
export const invoiceVersionSchema = z.object({ version });

export const invoiceLineSchema = z.object({
  id: z.uuid(), kind: z.enum(['visit', 'pharmacy', 'other', 'opening']), status: z.enum(INVOICE_STATUSES), number: text, day: z.string(), branchId: z.uuid(), branch: z.string(),
  /** Nobody: a sale at the pharmacy counter. */
  patient: patientLineSchema.nullable(),
  total: money, paid: money, credited: money,
  /** Below zero: to be given back. */
  due: money,
  /** In a branch the person works in, so it can be opened. */
  mine: z.boolean(),
});
export type InvoiceLine = z.infer<typeof invoiceLineSchema>;
const billHead = z.object({ clinic: z.string(), hasLogo: z.boolean(), legalName: text, taxNumber: text, branch: z.string(), address: text, phone: text, patient: text, mrn: text, patientAddress: text });
export type BillHead = z.infer<typeof billHead>;
export const invoiceSchema = invoiceLineSchema.extend({
  version: count, taxesIncluded: z.boolean(), practitionerId: z.uuid().nullable(), practitioner: text, visitDay: text,
  gross: money, discount: money, reduction: money, net: money, tax: money, discountReason: text, discountBy: text, note: text, issuedBy: text,
  head: billHead.extend({ note: text, practitioner: text }).nullable(),
  items: z.array(z.object({
    id: z.uuid(), serviceId: z.uuid().nullable(), procedureId: z.uuid().nullish(), name: z.string(), quantity: z.string(), listPrice: text, unitPrice: text, discount: z.string(), discountAmount: money, taxRateId: z.uuid().nullable(), taxName: text, taxRate: z.string(),
    net: money, tax: money, total: money, credited: money,
  })),
  taxes: z.array(z.object({ name: z.string(), rate: z.string(), amount: money })),
  payments: z.array(z.object({ id: z.uuid(), number: z.string(), day: z.string(), method: z.string(), reference: text, amount: money, left: money, by: z.string() })),
  refunds: z.array(z.object({ id: z.uuid(), kind: z.enum(['refund', 'correction']), number: z.string(), day: z.string(), method: z.string(), amount: money, reason: z.string(), by: z.string() })),
  creditNotes: z.array(z.object({ id: z.uuid(), number: z.string(), day: z.string(), reason: z.string(), net: money, tax: money, total: money, by: z.string(), items: z.array(z.object({ name: z.string(), total: money })) })),
});
export type Invoice = z.infer<typeof invoiceSchema>;
/** In the body of a POST: names do not belong in addresses (P-1). */
export const invoiceSearchSchema = z.object({ branchId: z.uuid(), view: z.enum(['draft', 'unpaid', 'all']), text: optionalText(80), before: z.uuid().nullable().default(null) });
export type InvoiceSearch = z.input<typeof invoiceSearchSchema>;
export const invoicePageSchema = z.object({ rows: z.array(invoiceLineSchema), more: z.boolean() });
export type InvoicePage = z.infer<typeof invoicePageSchema>;

const visitToBill = z.object({ encounterId: z.uuid(), day: z.string(), time: z.string(), practitioner: z.string(), branch: z.string(), patient: patientLineSchema });
export type VisitToBill = z.infer<typeof visitToBill>;
export const billingTodaySchema = z.object({
  toBill: z.array(visitToBill), drafts: count, owing: z.array(z.object({ patient: patientLineSchema, time: z.string(), balance: money })),
  /** Only for people who see the financial reports. */
  money: z.object({ collectedToday: money, revenueToday: money, revenueMonth: money, outstanding: money }).nullable(),
});
export type BillingToday = z.infer<typeof billingTodaySchema>;
export const patientBillingSchema = z.object({
  balance: money, toBill: z.array(visitToBill), invoices: z.array(invoiceLineSchema),
  payments: z.array(z.object({ id: z.uuid(), number: z.string(), day: z.string(), method: z.string(), amount: money, givenBack: money })),
});
export type PatientBilling = z.infer<typeof patientBillingSchema>;

// ---- Payments and corrections
export const paymentInputSchema = z.object({
  branchId: z.uuid(), patientId: z.uuid().nullable(), methodId: z.uuid(), amount, reference: optionalText(100),
  allocations: z.array(z.object({ invoiceId: z.uuid(), amount })).min(1).max(50),
});
export type PaymentInput = z.input<typeof paymentInputSchema>;
export const creditInputSchema = z.object({ reason, items: z.array(z.object({ itemId: z.uuid(), amount })).min(1).max(100) });
export type CreditInput = z.input<typeof creditInputSchema>;
export const refundInputSchema = z.object({
  invoiceId: z.uuid(), branchId: z.uuid(), amount, reason, kind: z.enum(['refund', 'correction']),
  /** How the money goes back. A correction goes back the way it came. */
  methodId: z.uuid().nullable(),
});
export type RefundInput = z.input<typeof refundInputSchema>;
export const receiptSchema = z.object({
  id: z.uuid(), patientId: z.uuid().nullable(), number: z.string(), day: z.string(), time: z.string(), method: z.string(), reference: text, amount: money, by: z.string(), head: billHead,
  invoices: z.array(z.object({ id: z.uuid(), number: z.string(), day: z.string(), total: money, amount: money, due: money })),
  refunds: z.array(z.object({ number: z.string(), day: z.string(), method: z.string(), amount: money, reason: z.string() })),
});
export type Receipt = z.infer<typeof receiptSchema>;

// ---- Expenses
export const expenseInputSchema = z.object({ branchId: z.uuid(), day, category: z.enum(EXPENSE_CATEGORIES), amount, methodId: z.uuid(), note: optionalText(300) });
export type ExpenseInput = z.input<typeof expenseInputSchema>;
export const expensesSchema = z.object({
  total: money, rows: z.array(z.object({ id: z.uuid(), day: z.string(), category: z.enum(EXPENSE_CATEGORIES), amount: money, method: z.string(), note: text, by: z.string(), reversed: z.boolean() })),
});
export type Expenses = z.infer<typeof expensesSchema>;

// ---- Reports
export const periodSchema = z.object({ from: day, to: day, branchId: z.uuid().optional() });
const share = z.object({ name: z.string().nullable(), revenue: money });
export const revenueReportSchema = z.object({
  revenue: money, tax: money, discounts: money, credits: money, refunds: money, invoices: count,
  byService: z.array(share.extend({ quantity: z.string() })), byPractitioner: z.array(share), byBranch: z.array(share),
});
export type RevenueReport = z.infer<typeof revenueReportSchema>;
export const collectionsReportSchema = z.object({
  onlyMine: z.boolean(), taken: money, givenBack: money, net: money, byMethod: z.array(z.object({ name: z.string(), taken: money, givenBack: money, net: money })),
  rows: z.array(z.object({ branch: z.string(), person: z.string(), method: z.string(), count, taken: money, givenBack: money, net: money })),
});
export type CollectionsReport = z.infer<typeof collectionsReportSchema>;
export const outstandingReportSchema = z.object({
  owed: money, owedToPatients: money, patients: count,
  rows: z.array(z.object({ patient: patientLineSchema.nullable(), days30: money, days60: money, days90: money, older: money, total: money })),
});
export type OutstandingReport = z.infer<typeof outstandingReportSchema>;
export const profitReportSchema = z.object({
  revenue: money, costOfGoods: money, expenses: money, profit: money,
  months: z.array(z.object({ month: z.string(), revenue: money, costOfGoods: money, expenses: money, profit: money })),
  byCategory: z.array(z.object({ category: z.enum(EXPENSE_CATEGORIES), amount: money })),
});
export type ProfitReport = z.infer<typeof profitReportSchema>;
export const reportExportSchema = periodSchema.extend({ report: z.enum(REPORT_KINDS) });
export type ReportExport = z.infer<typeof reportExportSchema>;
