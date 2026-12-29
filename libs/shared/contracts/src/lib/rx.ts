import { z } from 'zod';
import { NUMBERINGS, RX_COLORS_LIST, RX_DESIGNS, TOOTH_SURFACES } from './codes';

/** Prescriptions on paper: the design, and what stands on it beside the medicines. */
export const rxPaperSchema = z.object({ design: z.enum(RX_DESIGNS), color: z.enum(RX_COLORS_LIST), teeth: z.boolean(), plan: z.boolean(), /** The prices in the treatment plan. */ prices: z.boolean() });
export type RxPaperSettings = z.infer<typeof rxPaperSchema>;

const text = z.string().nullable(), count = z.number().int(), surfaces = z.array(z.enum(TOOTH_SURFACES));
/** The teeth on the day of a prescription, and the plans that the patient knows of. Never a note. */
export const rxDentalSchema = z.object({
  numbering: z.enum(NUMBERINGS), day: z.string(),
  conditions: z.array(z.object({ code: z.string(), name: z.string(), slot: z.string(), symbol: z.string(), treatment: z.boolean(), covers: z.boolean() })),
  records: z.array(z.object({ id: z.uuid(), tooth: count, surfaces, code: z.string(), day: z.string(), removedOn: text, thisVisit: z.boolean() })),
  plans: z.array(z.object({
    name: z.string(), status: z.string(), day: text, net: z.string(), tax: z.string(), total: z.string(),
    items: z.array(z.object({ phase: count, name: z.string(), tooth: count.nullable(), surfaces, chartCode: text, toothText: text, quantity: count, amount: z.string(), doneOn: text })),
  })),
});
export type RxDental = z.infer<typeof rxDentalSchema>;
