import { z } from 'zod';
import { printHeadSchema } from './clinical';
import { optionalText } from './clinic';
import { NUMBERINGS, PLAN_ACTIONS, PLAN_STATUSES, TOOTH_SURFACES } from './codes';

/** Tooth chart and treatment plans (docs 1.7, DN-1 to DN-7). Teeth are FDI numbers; amounts are decimal text (F-1). */

const text = z.string().nullable();
const count = z.number().int();
const version = count.positive();
const label = (max: number) => z.string().trim().min(1).max(max);
const amount = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, 'Enter an amount like 25 or 25.50');
/** 11 to 48 for adults, 51 to 85 for primary teeth. */
export const toothSchema = count.refine((t) => { const q = Math.floor(t / 10), n = t % 10; return q >= 1 && q <= 8 && n >= 1 && n <= (q <= 4 ? 8 : 5); }, 'There is no such tooth');
export const surfacesSchema = z.array(z.enum(TOOTH_SURFACES)).max(5);

const conditionSchema = z.object({ code: z.string(), name: z.string(), slot: z.string(), symbol: z.string(), /** The result of something that was done. */ treatment: z.boolean(), /** Hides what was there before. */ covers: z.boolean() });
export type DentalCondition = z.infer<typeof conditionSchema>;
const recordSchema = z.object({
  id: z.uuid(), tooth: count, surfaces: surfacesSchema, code: z.string(), status: z.enum(['existing', 'completed']), note: text, day: z.string(), by: z.string(), encounterId: z.uuid().nullable(),
  removedOn: text, removedFor: text,
});
export type DentalRecord = z.infer<typeof recordSchema>;

const planItemSchema = z.object({
  id: z.uuid(), phase: count, serviceId: z.uuid(), name: z.string(), chartCode: text, tooth: count.nullable(), surfaces: surfacesSchema, toothText: text, quantity: count, listPrice: text, price: text, amount: z.string(), note: text,
  fromItemId: z.uuid().nullable(), doneOn: text, doneIn: z.uuid().nullable(),
});
export type PlanItem = z.infer<typeof planItemSchema>;
export const treatmentPlanSchema = z.object({
  id: z.uuid(), version: count, patientId: z.uuid(), branchId: z.uuid(), name: z.string(), status: z.enum(PLAN_STATUSES), note: text, practitioner: text, day: z.string(), presentedOn: text, decidedOn: text, decidedBy: text,
  endReason: text, endedOn: text, replacesId: z.uuid().nullable(), document: z.object({ id: z.uuid(), title: z.string() }).nullable(), taxesIncluded: z.boolean(), net: z.string(), tax: z.string(), total: z.string(), items: z.array(planItemSchema),
});
export type TreatmentPlan = z.infer<typeof treatmentPlanSchema>;
export const treatmentPlanDocumentSchema = treatmentPlanSchema.extend({ head: printHeadSchema });
export type PlanDocument = z.infer<typeof treatmentPlanDocumentSchema>;

export const dentalChartSchema = z.object({
  numbering: z.enum(NUMBERINGS), conditions: z.array(conditionSchema), /** All of them, oldest first: the page works out what a day looked like. */ records: z.array(recordSchema), plans: z.array(treatmentPlanSchema),
  images: z.array(z.object({ id: z.uuid(), title: z.string(), dated: z.string(), teeth: z.array(count), mime: z.string() })),
});
export type DentalChart = z.infer<typeof dentalChartSchema>;

export const dentalRecordInputSchema = z.object({ branchId: z.uuid(), encounterId: z.uuid().nullable().default(null), teeth: z.array(toothSchema).min(1).max(32), surfaces: surfacesSchema.default([]), code: z.string().max(40), note: optionalText(300).default(null) });
export type DentalRecordInput = z.input<typeof dentalRecordInputSchema>;
export const dentalRemoveSchema = z.object({ branchId: z.uuid(), reason: label(300) });

const planItems = z.array(z.object({
  phase: count.min(1).max(9), serviceId: z.uuid(), tooth: toothSchema.nullable().default(null), surfaces: surfacesSchema.default([]), quantity: count.min(1).max(99).default(1), price: amount.nullable(), note: optionalText(300).default(null),
  fromItemId: z.uuid().nullable().default(null),
}).refine((i) => i.tooth !== null || !i.surfaces.length, { path: ['surfaces'], message: 'Surfaces need a tooth' })).max(100);
export const treatmentPlanInputSchema = z.object({ name: label(120), note: optionalText(1000), items: planItems });
export type TreatmentPlanInput = z.input<typeof treatmentPlanInputSchema>;
export const treatmentPlanCreateSchema = treatmentPlanInputSchema.extend({ patientId: z.uuid(), branchId: z.uuid() });
export const treatmentPlanUpdateSchema = treatmentPlanInputSchema.extend({ version });
export const treatmentPlanMoveSchema = z.object({ version, action: z.enum(PLAN_ACTIONS), /** Who agreed, or did not. */ by: optionalText(160).default(null), reason: optionalText(300).default(null), documentId: z.uuid().nullable().default(null) })
  .refine((m) => m.action !== 'stop' || m.reason !== null, { path: ['reason'], message: 'Say why' }).refine((m) => m.action !== 'accept' || m.by !== null, { path: ['by'], message: 'Say who agreed' });
export type PlanMove = z.input<typeof treatmentPlanMoveSchema>;
