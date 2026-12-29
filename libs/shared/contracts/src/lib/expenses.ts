import { z } from 'zod';
import { offset, optionalText } from './clinic';

/** What the clinic spends apart from its stock (docs 1.7: EX-1 to EX-8). Amounts are decimal text (F-1). */

const version = z.number().int().positive(), count = z.number().int(), day = z.iso.date(), text = z.string().nullable(), money = z.string();
const amount = z.string().regex(/^(?!0+(\.0+)?$)\d{1,8}(\.\d{1,2})?$/, 'Enter an amount like 25 or 25.50');
const noAmount = z.union([z.literal('').transform(() => null), amount]).nullable();
const category = z.string().regex(/^[a-z0-9_]{2,40}$/);
const name = z.string().trim().min(1).max(60);
const at = z.object({ day: z.string(), time: z.string() });

export const expenseInputSchema = z.object({
  branchId: z.uuid(), day, category, amount, payeeId: z.uuid().nullable().default(null), dueOn: day.nullable().default(null), reference: optionalText(60), note: optionalText(300),
  /** Paid now, all of it or `paidNow`. null: to be paid later. */
  methodId: z.uuid().nullable(), paidNow: noAmount.default(null), fileIds: z.array(z.uuid()).max(5).default([]),
});
export type ExpenseInput = z.input<typeof expenseInputSchema>;
export const expensePaymentInputSchema = z.object({ day, amount, methodId: z.uuid(), note: optionalText(300) });
export type ExpensePaymentInput = z.input<typeof expensePaymentInputSchema>;
export const expenseReverseSchema = z.object({ reason: optionalText(300) });
export const expenseSearchSchema = z.object({ from: day, to: day, status: z.enum(['all', 'open']).default('all'), category: category.optional(), payeeId: z.uuid().optional(), text: z.string().trim().max(100).optional(), offset });
export type ExpenseSearch = z.input<typeof expenseSearchSchema>;

export const expenseLineSchema = z.object({
  id: z.uuid(), day: z.string(), category: z.string(), payee: text, amount: money, paid: money, due: money, dueOn: text, note: text, reference: text, source: z.enum(['person', 'repeat', 'payroll']), by: z.string(), files: count,
  status: z.enum(['paid', 'partly_paid', 'open', 'overdue', 'reversed']),
});
export type ExpenseLine = z.infer<typeof expenseLineSchema>;
export const expensesSchema = z.object({ total: money, count, open: money, openCount: count, overdue: money, rows: z.array(expenseLineSchema) });
export type Expenses = z.infer<typeof expensesSchema>;
export const expenseSchema = expenseLineSchema.extend({
  branch: z.string(), categoryCode: z.string(), payeeId: z.uuid().nullable(), at, reversal: at.extend({ by: z.string(), reason: text }).nullable(),
  payments: z.array(z.object({ id: z.uuid(), day: z.string(), amount: money, method: z.string(), note: text, by: z.string(), reversed: z.boolean() })), receipts: z.array(z.object({ id: z.uuid(), mime: z.string() })),
});
export type Expense = z.infer<typeof expenseSchema>;

export const expenseOptionsSchema = z.object({
  categories: z.array(z.object({ code: z.string(), name: z.string(), budget: text, version: count })),
  payees: z.array(z.object({ id: z.uuid(), name: z.string(), phone: text, email: text, note: text, due: money, version: count })),
  methods: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export type ExpenseOptions = z.infer<typeof expenseOptionsSchema>;
/** A budget is for one month in the whole clinic. */
export const expenseCategoryInputSchema = z.object({ name, budget: noAmount, archived: z.boolean().default(false) });
export const expenseCategoryUpdateSchema = expenseCategoryInputSchema.extend({ version });
export type ExpenseCategoryInput = z.input<typeof expenseCategoryInputSchema>;
export const payeeInputSchema = z.object({ name: z.string().trim().min(1).max(120), phone: optionalText(40), email: optionalText(254), note: optionalText(300), archived: z.boolean().default(false) });
export const payeeUpdateSchema = payeeInputSchema.extend({ version });
export type PayeeInput = z.input<typeof payeeInputSchema>;

export const REPEAT_MONTHS = [1, 2, 3, 6, 12] as const;
export const expenseRepeatInputSchema = z.object({ branchId: z.uuid(), category, payeeId: z.uuid().nullable(), amount, note: optionalText(300), everyMonths: z.union(REPEAT_MONTHS.map((n) => z.literal(n))), nextOn: day, archived: z.boolean().default(false) });
export const expenseRepeatUpdateSchema = expenseRepeatInputSchema.extend({ version });
export type ExpenseRepeatInput = z.input<typeof expenseRepeatInputSchema>;
export const expenseRepeatSchema = z.object({ id: z.uuid(), category: z.string(), categoryCode: z.string(), payee: text, payeeId: z.uuid().nullable(), amount: money, note: text, everyMonths: count, nextOn: z.string(), version: count });
export type ExpenseRepeat = z.infer<typeof expenseRepeatSchema>;

const part = z.object({ name: z.string(), amount: money });
export const expenseReportSchema = z.object({
  total: money, paid: money, open: money, months: count, byMonth: z.array(z.object({ month: z.string(), amount: money })),
  /** `budget`: of these months, for all branches together only. */
  byCategory: z.array(part.extend({ budget: text })), byPayee: z.array(part), byMethod: z.array(part), byBranch: z.array(part),
});
export type ExpenseReport = z.infer<typeof expenseReportSchema>;
