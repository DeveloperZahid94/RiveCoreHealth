import { z } from 'zod';
import { offset, optionalEmail, optionalText, pageOf } from './clinic';
import { CONSENT_KINDS, DOCUMENT_CATEGORIES, HEALTH_KINDS, IDENTIFIER_KINDS, PATIENT_STATUSES, SEVERITIES, SEXES } from './codes';

/** Patients (docs 1.7, PT-1 to PT-12). What a role may not see is missing from the answer, not hidden by the web app. */

const version = z.number().int().positive();
const label = (max: number, min = 1) => z.string().trim().min(min).max(max);
const day = z.iso.date();

/** One line of a list. A restricted patient is a name and a number. */
export const patientLineSchema = z.object({
  id: z.uuid(), mrn: z.string(), fullName: z.string(), restricted: z.boolean(), status: z.enum(PATIENT_STATUSES),
  sex: z.enum(SEXES).nullable(), birthDate: z.string().nullable(), birthEstimated: z.boolean(), phone: z.string().nullable(),
});
export type PatientLine = z.infer<typeof patientLineSchema>;

/** Sent in the body: what is searched for is patient data and stays out of addresses (P-1). */
export const patientSearchSchema = z.object({ text: z.string().max(100), offset });
export const patientPageSchema = pageOf(patientLineSchema);
export type PatientPage = z.infer<typeof patientPageSchema>;

const identity = {
  fullName: label(160, 2), sex: z.enum(SEXES), birthDate: day,
  /** Worked out from an age: shown as "about". */
  birthEstimated: z.boolean(),
  phone: label(40, 5),
};
export const patientDuplicateSchema = z.object({ fullName: identity.fullName, birthDate: identity.birthDate, phone: identity.phone });
export const identifierSchema = z.object({ kind: z.enum(IDENTIFIER_KINDS), value: label(60) });
export const contactSchema = z.object({ fullName: label(160), relation: label(60), phone: optionalText(40), guardian: z.boolean() });
export const patientInputSchema = z.object({
  ...identity, email: optionalEmail, address: optionalText(500),
  /** Agreed to messages by WhatsApp. */
  wantsWhatsapp: z.boolean().optional(),
  identifiers: z.array(identifierSchema).max(IDENTIFIER_KINDS.length).refine((l) => new Set(l.map((i) => i.kind)).size === l.length, { error: 'Enter each kind once' }).default([]),
  contacts: z.array(contactSchema).max(10).default([]),
});
export const patientCreateSchema = patientInputSchema.extend({ branchId: z.uuid(), /** The person has seen the likely duplicates. */ duplicateOk: z.boolean().default(false) });
export const patientUpdateSchema = patientInputSchema.extend({ version, status: z.enum(PATIENT_STATUSES) });
export type PatientInput = z.input<typeof patientInputSchema>;

export const healthItemSchema = z.object({
  id: z.uuid(), kind: z.enum(HEALTH_KINDS), name: z.string(), detail: z.string().nullable(), severity: z.enum(SEVERITIES).nullable(), ended: z.boolean(), version: z.number().int(),
});
export type HealthItem = z.infer<typeof healthItemSchema>;
const healthInput = { name: label(200), detail: optionalText(500), severity: z.enum(SEVERITIES).nullable().default(null) };
export const healthItemInputSchema = z.object({ kind: z.enum(HEALTH_KINDS), ...healthInput });
export const healthItemUpdateSchema = z.object({ version, ended: z.boolean(), ...healthInput });
export const noAllergiesSchema = z.object({ none: z.boolean() });

const consentSchema = z.object({
  id: z.uuid(), kind: z.enum(CONSENT_KINDS), givenOn: z.string(), givenBy: z.string().nullable(), withdrawnAt: z.string().nullable(),
  document: z.object({ id: z.uuid(), title: z.string() }).nullable(),
});
export type Consent = z.infer<typeof consentSchema>;
export const consentInputSchema = z.object({ kind: z.enum(CONSENT_KINDS), givenOn: day, givenBy: optionalText(160), documentId: z.uuid().nullable() });

export const patientSchema = z.object({
  id: z.uuid(), version: z.number().int(), mrn: z.string(), fullName: z.string(), sex: z.enum(SEXES), birthDate: z.string(), birthEstimated: z.boolean(),
  phone: z.string(), email: z.string().nullable(), address: z.string().nullable(), wantsWhatsapp: z.boolean(), status: z.enum(PATIENT_STATUSES), hasPhoto: z.boolean(),
  registeredAt: z.string(), branch: z.string(), noKnownAllergies: z.boolean(), restricted: z.boolean(),
  mergedInto: z.object({ id: z.uuid(), mrn: z.string(), fullName: z.string() }).nullable(),
  identifiers: z.array(z.object({ kind: z.enum(IDENTIFIER_KINDS), value: z.string() })),
  contacts: z.array(z.object({ fullName: z.string(), relation: z.string(), phone: z.string().nullable(), guardian: z.boolean() })),
  /** The person may see the clinical part; without it `health` holds allergies and alerts only. */
  clinical: z.boolean(),
  health: z.array(healthItemSchema),
  consents: z.array(consentSchema),
  /** What the patient still owes; null for people who do not work with invoices. */
  balance: z.string().nullable(),
  nextAppointment: z.object({ day: z.string(), time: z.string() }).nullable(),
  /** For owners only. */
  restrictedTo: z.array(z.uuid()).nullable(),
});
export type Patient = z.infer<typeof patientSchema>;

export const timelineSchema = z.array(z.object({
  kind: z.enum(['registered', 'document', 'consent_given', 'consent_withdrawn', 'merged', 'visit', 'prescription', 'invoice']), at: z.string(), title: z.string().nullable(), by: z.string().nullable(),
}));
export type TimelineEntry = z.infer<typeof timelineSchema>[number];

export const restrictSchema = z.object({ version, restricted: z.boolean(), userIds: z.array(z.uuid()).max(500) });
export const mergeSchema = z.object({ intoId: z.uuid() });

/** An uploaded file waiting to be used. */
export const fileSchema = z.object({ id: z.uuid() });
export const fileRefSchema = z.object({ fileId: z.uuid().nullable() });
export const documentInputSchema = z.object({ fileId: z.uuid(), category: z.enum(DOCUMENT_CATEGORIES), title: label(160), dated: day, /** FDI numbers, with the dental module. */ teeth: z.array(z.number().int().min(11).max(85)).max(32).default([]), encounterId: z.uuid().nullable().default(null) });
export type DocumentInput = z.input<typeof documentInputSchema>;
export const documentSchema = z.object({
  id: z.uuid(), category: z.enum(DOCUMENT_CATEGORIES), title: z.string(), dated: z.string(), teeth: z.array(z.number().int()), mime: z.string(), sizeBytes: z.number().int(), addedAt: z.string(), addedBy: z.string(),
  /** The patient sees it in the portal. */ released: z.boolean(),
});
export type PatientDocument = z.infer<typeof documentSchema>;
