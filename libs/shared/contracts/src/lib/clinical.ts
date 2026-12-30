import { z } from 'zod';
import { optionalText } from './clinic';
import { FIELD_TYPES, FREQUENCIES, LETTER_KINDS, PRESCRIPTION_STATUSES, ROUTES, SEVERITIES, SEXES, TOOTH_SURFACES } from './codes';
import { patientLineSchema } from './patient';
import { rxDentalSchema, rxPaperSchema } from './rx';
import { ticketSchema } from './scheduling';

/** Visits, vitals, templates, prescriptions (docs 1.7, EM-1 to EM-11). What a person may read is decided in the database. */

const version = z.number().int().positive();
const label = (max: number) => z.string().trim().min(1).max(max);
const day = z.iso.date();
const moment = z.object({ day: z.string(), time: z.string() });
const text = z.string().nullable();
const count = z.number().int();

// ---- Templates: what is asked in a visit
const fieldSchema = z.object({
  /** Stays the same when the label changes, so that answers keep their question. */
  key: z.string().regex(/^[a-z0-9_]{1,40}$/), label: label(80), type: z.enum(FIELD_TYPES), unit: optionalText(20).optional(),
  options: z.array(label(60)).max(20).optional(), required: z.boolean().optional(),
});
export type TemplateField = z.infer<typeof fieldSchema>;
export const definitionSchema = z.object({ sections: z.array(z.object({ title: label(80), fields: z.array(fieldSchema).max(30) })).min(1).max(15) }).superRefine((d, ctx) => {
  const seen = new Set<string>();
  d.sections.forEach((s, i) => s.fields.forEach((f, j) => {
    const problem = (message: string) => ctx.addIssue({ code: 'custom', path: ['sections', i, 'fields', j], message });
    if (seen.has(f.key)) problem('Each question needs its own key');
    seen.add(f.key);
    if (f.type === 'choice' && (f.options?.length ?? 0) < 2) problem('A choice needs at least two answers');
  }));
});
export type TemplateDefinition = z.infer<typeof definitionSchema>;
export const templateInputSchema = z.object({ name: label(120), definition: definitionSchema });
export const templateUpdateSchema = templateInputSchema.extend({ version, archived: z.boolean().default(false) });
export type TemplateInput = z.input<typeof templateInputSchema>;
export const templateSchema = z.object({ id: z.uuid(), version: count, name: z.string(), number: count, definition: definitionSchema, changedAt: z.string() });
export type Template = z.infer<typeof templateSchema>;

// ---- Vitals: always metric, as measured
const measured = (min: number, max: number, step = 1) => z.number().min(min).max(max).multipleOf(step).nullable().default(null);
export const vitalsInputSchema = z.object({
  systolic: measured(40, 300), diastolic: measured(20, 200), pulse: measured(20, 300), temperatureC: measured(30, 45, 0.1), breaths: measured(4, 120), spo2: measured(40, 100),
  weightKg: measured(0.3, 500, 0.01), heightCm: measured(20, 260, 0.1), headCm: measured(20, 70, 0.1), glucose: measured(0.5, 60, 0.1), pain: measured(0, 10),
}).superRefine((v, ctx) => {
  if (Object.values(v).every((x) => x === null)) ctx.addIssue({ code: 'custom', path: ['systolic'], message: 'Enter at least one value' });
  if ((v.systolic === null) !== (v.diastolic === null)) ctx.addIssue({ code: 'custom', path: [v.systolic === null ? 'systolic' : 'diastolic'], message: 'Blood pressure needs both values' });
  else if (v.systolic !== null && v.diastolic !== null && v.diastolic >= v.systolic) ctx.addIssue({ code: 'custom', path: ['diastolic'], message: 'The lower value must be lower than the upper one' });
});
export type VitalsInput = z.input<typeof vitalsInputSchema>;
export const vitalsSaveSchema = z.object({ branchId: z.uuid(), values: vitalsInputSchema });
const value = z.number().nullable();
export const vitalsSchema = z.object({
  id: z.uuid(), encounterId: z.uuid().nullable(), measuredAt: z.string(), /** On the clock of the branch, like the visit. */ measured: moment, by: z.string(), mine: z.boolean(),
  systolic: value, diastolic: value, pulse: value, temperatureC: value, breaths: value, spo2: value, weightKg: value, heightCm: value, headCm: value, glucose: value, pain: value,
});
export type Vitals = z.infer<typeof vitalsSchema>;

/** Before the doctor: reason, allergies, vitals. Reception does it without the medical records (EM-12). */
export const preparationInputSchema = z.object({
  reason: optionalText(300), /** Only new ones. */ allergies: z.array(z.object({ name: label(200), severity: z.enum(SEVERITIES) })).max(10).default([]),
  /** Null: not asked. */ noKnownAllergies: z.boolean().nullable().default(null), /** Null: nothing was measured. */ vitals: vitalsInputSchema.nullable().default(null),
});
export type PreparationInput = z.input<typeof preparationInputSchema>;
export const preparationSchema = z.object({
  reason: text, noKnownAllergies: z.boolean(), allergies: z.array(z.object({ id: z.uuid(), name: z.string(), severity: z.enum(SEVERITIES).nullable() })), /** Since the patient arrived. */ vitals: z.array(vitalsSchema),
});
export type Preparation = z.infer<typeof preparationSchema>;

// ---- Prescriptions
export const rxLineInputSchema = z.object({
  itemId: z.uuid().nullable().default(null), medicineCode: z.string().max(120).nullable().default(null), name: label(240),
  dose: label(80), route: z.enum(ROUTES), frequency: z.enum(FREQUENCIES), durationDays: z.number().int().min(1).max(365).nullable(),
  quantity: z.string().regex(/^(?!0+(\.0+)?$)\d{1,5}(\.\d{1,2})?$/, 'Enter a quantity like 21'), instructions: optionalText(300), overrideReason: optionalText(300),
});
export type RxLineInput = z.input<typeof rxLineInputSchema>;
export const rxSaveSchema = z.object({ version: version.nullable(), note: optionalText(500), items: z.array(rxLineInputSchema).max(30) });
export const rxIssueSchema = z.object({ version });
export const reasonSchema = z.object({ reason: label(200) });
const rxLineSchema = z.object({
  id: z.uuid(), itemId: z.uuid().nullable(), medicineCode: text, name: z.string(), dose: z.string(), route: z.enum(ROUTES), frequency: z.enum(FREQUENCIES), durationDays: count.nullable(), quantity: z.string(),
  instructions: text, overrideReason: text,
  /** Recorded allergies of the patient that this medicine touches. */
  allergies: z.array(z.string()),
  /** False: not in the list of known medicines, so only its name could be compared. */
  checked: z.boolean(),
});
export type RxLine = z.infer<typeof rxLineSchema>;
export const prescriptionSchema = z.object({
  id: z.uuid(), version: count, encounterId: z.uuid(), number: text, note: text, practitionerId: z.uuid(), practitioner: z.string(), status: z.enum(PRESCRIPTION_STATUSES),
  day: text, validUntil: text, cancelReason: text, items: z.array(rxLineSchema),
});
export type Prescription = z.infer<typeof prescriptionSchema>;
export const printHeadSchema = z.object({
  clinic: z.string(), legalName: text, hasLogo: z.boolean(), branch: z.string(), address: text, phone: text, practitionerId: z.uuid(), practitioner: z.string(), registrationNo: text, hasSignature: z.boolean(), note: text,
});
export type PrintHead = z.infer<typeof printHeadSchema>;
export const prescriptionDocumentSchema = prescriptionSchema.extend({
  head: printHeadSchema, paper: rxPaperSchema, dental: rxDentalSchema.nullable(),
  patient: z.object({ id: z.uuid(), mrn: z.string(), fullName: z.string(), sex: z.enum(SEXES), birthDate: z.string(), birthEstimated: z.boolean(), noKnownAllergies: z.boolean(), allergies: z.array(z.string()) }),
});
export type PrescriptionDocument = z.infer<typeof prescriptionDocumentSchema>;

export const searchTextSchema = z.object({ text: z.string().max(100) });
export const medicineSchema = z.object({ itemId: z.uuid().nullable(), medicineCode: text, name: z.string(), genericName: text, /** In the clinic's own list. */ own: z.boolean() });
export type Medicine = z.infer<typeof medicineSchema>;
export const allergyCheckInputSchema = z.object({ medicineCode: z.string().max(120).nullable().default(null), name: label(240) });
export const allergyCheckSchema = rxLineSchema.pick({ allergies: true, checked: true });
export type AllergyCheck = z.infer<typeof allergyCheckSchema>;
export const favouriteSchema = z.object({ id: z.uuid(), line: rxLineInputSchema });
export type Favourite = z.infer<typeof favouriteSchema>;

// ---- Visits
export const encounterStartSchema = z.union([
  z.object({ ticketId: z.uuid() }),
  /** With a day and time: written afterwards. */
  z.object({ patientId: z.uuid(), branchId: z.uuid(), day: day.optional(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00').optional() })
    .refine((v) => !v.day === !v.time, { path: ['time'], message: 'Enter the day and the time' }),
]);
export type EncounterStart = { ticketId: string } | { patientId: string; branchId: string; day?: string; time?: string };
const answer = z.union([z.string().max(10_000), z.number(), z.boolean(), z.array(z.string().max(100)).max(20), z.null()]);
export type Answer = z.infer<typeof answer>;
const diagnosis = z.object({ name: label(200), icd10: z.string().max(10).nullable().default(null) });
export const encounterSaveSchema = z.object({
  version, templateId: z.uuid().nullable(), answers: z.record(z.string().regex(/^[a-z0-9_]{1,40}$/), answer).refine((a) => Object.keys(a).length <= 450, 'Too many answers'),
  diagnoses: z.array(diagnosis).max(30), procedures: z.array(z.object({
    serviceId: z.uuid(), quantity: z.number().int().min(1).max(99).default(1), note: optionalText(300), tooth: z.number().int().min(11).max(85).nullable().default(null), surfaces: z.array(z.enum(TOOTH_SURFACES)).max(5).default([]),
    /** Something from an accepted treatment plan: signing the visit marks it as done. */
    planItemId: z.uuid().nullable().default(null),
  })).max(50),
});
export type EncounterSave = z.input<typeof encounterSaveSchema>;
export const encounterSignSchema = z.object({ version });
export const addendumSchema = z.object({ body: label(4000) });
export const letterInputSchema = z.object({ kind: z.enum(LETTER_KINDS), recipient: optionalText(200), body: label(4000), firstDay: day.nullable().default(null), lastDay: day.nullable().default(null) }).superRefine((l, ctx) => {
  if (!l.firstDay !== !l.lastDay) ctx.addIssue({ code: 'custom', path: [l.firstDay ? 'lastDay' : 'firstDay'], message: 'Enter both days, or neither' });
  else if (l.firstDay && l.lastDay && l.lastDay < l.firstDay) ctx.addIssue({ code: 'custom', path: ['lastDay'], message: 'The last day is before the first' });
});
export type LetterInput = z.input<typeof letterInputSchema>;
const letterSchema = z.object({ id: z.uuid(), kind: z.enum(LETTER_KINDS), recipient: text, body: z.string(), firstDay: text, lastDay: text, day: z.string(), head: printHeadSchema });
export type Letter = z.infer<typeof letterSchema>;

const encounterStatus = z.enum(['open', 'signed']);
export const encounterSchema = z.object({
  id: z.uuid(), version: count, status: encounterStatus, patientId: z.uuid(), branchId: z.uuid(), practitionerId: z.uuid(), visit: moment, entered: moment,
  /** Entered well after the visit: both times are shown (C-12). */
  enteredLater: z.boolean(), signed: moment.nullable(), signedBy: text, writer: z.string(),
  /** This person is the one who writes it now. */
  writing: z.boolean(), mine: z.boolean(), /** Why the patient came, written down at the desk. */ reason: text, answers: z.record(z.string(), answer),
  template: z.object({ id: z.uuid(), name: z.string(), number: count, definition: definitionSchema }).nullable(),
  diagnoses: z.array(z.object({ name: z.string(), icd10: text })), procedures: z.array(z.object({ serviceId: z.uuid(), service: z.string(), quantity: count, note: text, tooth: count.nullable(), surfaces: z.array(z.enum(TOOTH_SURFACES)), planItemId: z.uuid().nullable(), toothText: text })),
  vitals: z.array(vitalsSchema), prescriptions: z.array(prescriptionSchema), addenda: z.array(z.object({ id: z.uuid(), body: z.string(), by: z.string(), at: moment })), letters: z.array(letterSchema),
  documents: z.array(z.object({ id: z.uuid(), title: z.string(), mime: z.string() })), head: printHeadSchema,
});
export type Encounter = z.infer<typeof encounterSchema>;

export const patientVisitsSchema = z.object({
  visits: z.array(z.object({ id: z.uuid(), status: encounterStatus, visit: moment, branch: z.string(), practitioner: z.string(), template: text, diagnoses: z.array(z.string()), procedures: z.array(z.string()) })),
  vitals: z.array(vitalsSchema), prescriptions: z.array(prescriptionSchema),
});
export type PatientVisits = z.infer<typeof patientVisitsSchema>;

export const myWorkSchema = z.object({
  /** The signed-in person sees patients. */
  practitioner: z.boolean(), queue: z.array(ticketSchema),
  /** Still to come today. */
  later: z.array(z.object({ id: z.uuid(), patient: patientLineSchema, time: z.string(), service: text })),
  unsigned: z.array(z.object({ id: z.uuid(), patient: patientLineSchema, visit: moment, branch: z.string() })),
  followUps: z.array(z.object({ id: z.uuid(), patient: patientLineSchema, reason: text, dueOn: z.string() })),
});
export type MyWork = z.infer<typeof myWorkSchema>;
export const icd10Schema = z.object({ code: z.string(), name: z.string() });
export type Icd10 = z.infer<typeof icd10Schema>;

// ---- Report
export const rxReportQuerySchema = z.object({ from: day, to: day, branchId: z.uuid().optional(), practitionerId: z.uuid().optional() });
export const rxReportSchema = z.object({
  prescriptions: count, cancelled: count, medicines: count, overrides: count,
  /** Never handed out, and handed out as something else. Only with the clinic's own pharmacy. */
  notCollected: count.nullable(), substitutions: count.nullable(),
  byMedicine: z.array(z.object({ name: z.string(), times: count, quantity: z.string(), overrides: count })),
  byPractitioner: z.array(z.object({ id: z.uuid(), name: z.string(), prescriptions: count, cancelled: count, medicines: count, overrides: count })),
});
export type RxReport = z.infer<typeof rxReportSchema>;
