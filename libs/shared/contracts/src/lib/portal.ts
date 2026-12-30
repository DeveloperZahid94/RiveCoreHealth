import { z } from 'zod';
import { optionalText } from './clinic';
import { APPOINTMENT_STATUSES, DOCUMENT_CATEGORIES, FREQUENCIES, INVOICE_STATUSES, PORTAL_LINK_ACTIONS, PORTAL_RELATIONS, PRESCRIPTION_STATUSES, ROUTES, SEXES, THEMES } from './codes';
import { patientLineSchema } from './patient';
import { appointmentLineSchema } from './scheduling';
import { rxDentalSchema, rxPaperSchema } from './rx';
import { answersInputSchema, bookingQuestionsSchema } from './questions';
import { ownReviewSchema, publicReviewsSchema } from './reviews';
import { publicSiteSchema } from './sites';

/** Patient portal and online booking (docs 5). Days and times are on the branch's clock. */

const day = z.iso.date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00');
const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
const holdToken = z.string().min(20).max(100);
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

// ---- The public page: only what the clinic has made public
export const publicClinicSchema = z.object({
  slug: z.string(), name: z.string(), theme: z.enum(THEMES), currency: z.string(), hasLogo: z.boolean(), phone: z.string().nullable(), email: z.string().nullable(), website: z.string().nullable(),
  /** False: nothing can be booked online, but patients can still sign in. */
  booking: z.boolean(), /** The clinic answers each request first. */ approval: z.boolean(), cancelHours: z.number().int(), policy: z.string().nullable(),
  site: publicSiteSchema, reviews: publicReviewsSchema, questions: bookingQuestionsSchema,
  branches: z.array(z.object({
    id: z.uuid(), name: z.string(), address: z.string().nullable(), phone: z.string().nullable(), timezone: z.string(), bookable: z.boolean(),
    hours: z.array(z.object({ weekday: z.number().int(), from: z.string(), to: z.string() })), holidays: z.array(z.object({ day: z.string(), name: z.string() })),
  })),
  services: z.array(z.object({ id: z.uuid(), name: z.string(), category: z.string(), durationMin: z.number().int(), price: z.string().nullable(), practitionerIds: z.array(z.uuid()) })),
  practitioners: z.array(z.object({ id: z.uuid(), name: z.string(), about: z.string().nullable(), hasPhoto: z.boolean(), specialties: z.array(z.string()), branchIds: z.array(z.uuid()) })),
});
export type PublicClinic = z.infer<typeof publicClinicSchema>;
export type PublicBranch = PublicClinic['branches'][number];
export type PublicService = PublicClinic['services'][number];
export type PublicPractitioner = PublicClinic['practitioners'][number];

const range = { practitionerId: z.uuid().optional(), from: day.optional(), days: z.coerce.number().int().min(1).max(14).default(7) };
export const publicTimesQuerySchema = z.object({ branchId: z.uuid(), serviceId: z.uuid(), ...range });
export const moveTimesQuerySchema = z.object(range);
export const bookableTimesSchema = z.object({
  timezone: z.string(), today: z.string(), /** The last day that can be booked. */ last: z.string(), days: z.array(z.object({ day: z.string(), times: z.array(z.string()) })),
  /** When all days are full: the next one with a free time. */ next: z.string().nullable(),
});
export type BookableTimes = z.infer<typeof bookableTimesSchema>;

const chosenTime = z.object({ day, time, /** null: whoever is free. */ practitionerId: z.uuid().nullable() });
export const holdInputSchema = chosenTime.extend({ branchId: z.uuid(), serviceId: z.uuid(), /** The one it replaces. */ hold: holdToken.nullable().default(null) });
export type HoldInput = z.input<typeof holdInputSchema>;
export const holdReleaseSchema = z.object({ hold: holdToken });
export const holdSchema = z.object({ hold: z.string(), practitionerId: z.uuid(), practitioner: z.string(), seconds: z.number().int() });
export type Hold = z.infer<typeof holdSchema>;

// ---- Signing in with a code
export const portalCodeRequestSchema = z.object({ email });
export const portalCodeSchema = z.object({ email, code: z.string().trim().regex(/^\d{6}$/, 'Enter the six digits from the email') });

// ---- The account and its people
export const portalMeSchema = z.object({
  email: z.string(), fullName: z.string().nullable(), phone: z.string().nullable(), address: z.string().nullable(), wantsReminders: z.boolean(), wantsRecalls: z.boolean(), wantsWhatsapp: z.boolean(), /** The clinic can send by WhatsApp. */ whatsapp: z.boolean(),
  people: z.array(z.object({
    patientId: z.uuid(), fullName: z.string(), birthDate: z.string(), relation: z.enum(PORTAL_RELATIONS), /** The clinic has confirmed that the account may see the record. */ verified: z.boolean(),
    /** Old enough to have an account of their own. */ closed: z.boolean(),
  })),
});
export type PortalMe = z.infer<typeof portalMeSchema>;
export type PortalPerson = PortalMe['people'][number];
export const portalPersonInputSchema = z.object({
  relation: z.enum(PORTAL_RELATIONS), fullName: text(160), sex: z.enum(SEXES), birthDate: day, branchId: z.uuid().nullable().default(null),
  phone: z.union([z.literal('').transform(() => null), text(40, 5)]).nullish().transform((v) => v ?? null), /** Whoever books for somebody else. */ holderName: optionalText(160),
}).refine((p) => p.relation !== 'self' || p.phone, { path: ['phone'], message: 'Enter a phone number' });
export type PortalPersonInput = z.input<typeof portalPersonInputSchema>;
export const portalMeInputSchema = z.object({ phone: text(40, 5), address: optionalText(500), wantsReminders: z.boolean(), wantsRecalls: z.boolean(), wantsWhatsapp: z.boolean().optional() });
export type PortalMeInput = z.input<typeof portalMeInputSchema>;

// ---- Appointments
export const portalAppointmentSchema = z.object({
  id: z.uuid(), version: z.number().int(), patientId: z.uuid(), patient: z.string(), branchId: z.uuid(), branch: z.string(), address: z.string().nullable(), phone: z.string().nullable(), timezone: z.string(),
  serviceId: z.uuid(), service: z.string(), practitionerId: z.uuid(), practitioner: z.string(), day: z.string(), from: z.string(), to: z.string(), startsAt: z.string(), endsAt: z.string(),
  status: z.enum(APPOINTMENT_STATUSES), needsApproval: z.boolean(), upcoming: z.boolean(), canCancel: z.boolean(), canMove: z.boolean(),
  /** How many prescriptions and files belong to it. Only the list knows. */ files: z.number().int().default(0), canReview: z.boolean().default(false), review: ownReviewSchema.nullable().default(null),
});
export type PortalAppointment = z.infer<typeof portalAppointmentSchema>;
export const portalBookSchema = z.object({ hold: holdToken, patientId: z.uuid(), note: optionalText(300), /** By the id of the clinic's question. */ answers: answersInputSchema.default({}) });
export type PortalBookInput = z.input<typeof portalBookSchema>;
export const portalCancelSchema = z.object({ reason: optionalText(200) });
export const portalMoveSchema = chosenTime.extend({ version: z.number().int().positive() });
export type PortalMoveInput = z.input<typeof portalMoveSchema>;

// ---- Records
export const portalPrescriptionSchema = z.object({
  id: z.uuid(), number: z.string(), status: z.enum(PRESCRIPTION_STATUSES), day: z.string(), validUntil: z.string(), note: z.string().nullable(), practitioner: z.string(), /** The visit it belongs to, when that was an appointment. */ appointmentId: z.uuid().nullable(),
  items: z.array(z.object({ name: z.string(), dose: z.string().nullable(), route: z.enum(ROUTES).nullable(), frequency: z.enum(FREQUENCIES).nullable(), durationDays: z.number().int().nullable(), quantity: z.string().nullable(), instructions: z.string().nullable() })),
});
export type PortalPrescription = z.infer<typeof portalPrescriptionSchema>;
export const portalPrescriptionDetailSchema = portalPrescriptionSchema.extend({
  paper: rxPaperSchema, dental: rxDentalSchema.nullable(),
  head: z.object({ clinic: z.string(), legalName: z.string().nullable(), hasLogo: z.boolean(), branch: z.string(), address: z.string().nullable(), phone: z.string().nullable(), practitioner: z.string(), registrationNo: z.string().nullable(), note: z.string().nullable() }),
  patient: z.object({ fullName: z.string(), birthDate: z.string(), mrn: z.string() }),
});
export type PortalPrescriptionDetail = z.infer<typeof portalPrescriptionDetailSchema>;
export const portalRecordsSchema = z.object({
  prescriptions: z.array(portalPrescriptionSchema),
  documents: z.array(z.object({ id: z.uuid(), title: z.string(), category: z.enum(DOCUMENT_CATEGORIES), day: z.string(), mime: z.string(), sizeBytes: z.number().int(), appointmentId: z.uuid().nullable() })),
});
export type PortalDocument = PortalRecords['documents'][number];
export type PortalRecords = z.infer<typeof portalRecordsSchema>;

export const portalBillsSchema = z.object({
  balance: z.string(),
  invoices: z.array(z.object({ id: z.uuid(), number: z.string(), day: z.string(), status: z.enum(INVOICE_STATUSES), total: z.string(), due: z.string() })),
  /** Treatment plans that were presented: an estimate to accept (docs 5.6). */
  plans: z.array(z.object({
    id: z.uuid(), version: z.number().int(), name: z.string(), status: z.enum(['presented', 'accepted', 'in_progress', 'completed']), presentedOn: z.string().nullable(), decidedOn: z.string().nullable(), practitioner: z.string(), note: z.string().nullable(),
    taxesIncluded: z.boolean(), net: z.string(), tax: z.string(), total: z.string(),
    items: z.array(z.object({ id: z.uuid(), phase: z.number().int(), name: z.string(), toothText: z.string().nullable(), quantity: z.number().int(), amount: z.string(), done: z.boolean() })),
  })),
});
export type PortalBills = z.infer<typeof portalBillsSchema>;
export type PortalPlan = PortalBills['plans'][number];
export const portalPlanAcceptSchema = z.object({ version: z.number().int().positive() });

const posted = z.object({ number: z.string(), day: z.string(), amount: z.string() });
export const portalInvoiceSchema = z.object({
  id: z.uuid(), number: z.string(), day: z.string(), status: z.enum(INVOICE_STATUSES), practitioner: z.string().nullable(), note: z.string().nullable(), taxesIncluded: z.boolean(),
  head: z.object({ clinic: z.string(), hasLogo: z.boolean(), legalName: z.string().nullable(), taxNumber: z.string().nullable(), branch: z.string(), address: z.string().nullable(), phone: z.string().nullable(), patient: z.string().nullable(), mrn: z.string().nullable(), patientAddress: z.string().nullable() }),
  net: z.string(), tax: z.string(), total: z.string(), credited: z.string(), paid: z.string(), due: z.string(),
  items: z.array(z.object({ name: z.string(), quantity: z.string(), unitPrice: z.string(), discount: z.string(), taxName: z.string().nullable(), taxRate: z.string().nullable(), total: z.string() })),
  payments: z.array(posted.extend({ method: z.string() })), refunds: z.array(posted.extend({ method: z.string() })), creditNotes: z.array(posted),
});
export type PortalInvoice = z.infer<typeof portalInvoiceSchema>;

// ---- What staff do about it
export const portalInboxSchema = z.object({
  requests: z.array(appointmentLineSchema),
  people: z.array(z.object({
    id: z.uuid(), patient: patientLineSchema, relation: z.enum(PORTAL_RELATIONS), verified: z.boolean(), needsReview: z.boolean(), email: z.string(), holder: z.string().nullable(), addedAt: z.string(),
    /** Records that may be the same person. */ similar: z.array(patientLineSchema),
  })),
});
export type PortalInbox = z.infer<typeof portalInboxSchema>;
export const portalLinkActionSchema = z.object({ action: z.enum(PORTAL_LINK_ACTIONS) });
export const patientPortalSchema = z.object({
  wantsReminders: z.boolean(), wantsRecalls: z.boolean(),
  links: z.array(z.object({ id: z.uuid(), email: z.string(), holder: z.string().nullable(), relation: z.enum(PORTAL_RELATIONS), verified: z.boolean(), closed: z.boolean(), addedAt: z.string() })),
});
export type PatientPortal = z.infer<typeof patientPortalSchema>;
export const releaseSchema = z.object({ released: z.boolean() });

// ---- Links that work without signing in
export const linkTokenSchema = z.object({ token: z.string().min(20).max(100) });
export const recallLinkSchema = z.object({ clinic: z.string(), stopped: z.boolean() });
export type RecallLink = z.infer<typeof recallLinkSchema>;
export const queueScreenSchema = z.object({ clinic: z.string(), branch: z.string(), time: z.string(), called: z.array(z.object({ number: z.number().int(), room: z.string().nullable() })), waiting: z.number().int() });
export type QueueScreen = z.infer<typeof queueScreenSchema>;
