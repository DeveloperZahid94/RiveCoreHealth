import { z } from 'zod';
import { FEATURES, LOG_KINDS, SEXES, SUPPORT_SCOPES, SUPPORT_STATUSES, TENANT_STATUSES } from './codes';

/** What owners and the Super Admin console do for a whole clinic (Phase 10). */

const day = z.iso.date(), count = z.number().int(), money = z.string();
const page = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), nextCursor: z.uuid().nullable() });
const version = z.number().int().positive();
/** Asked again before something that cannot be undone or that leaves the clinic. `code`: when two-step sign-in is on. */
export const proofSchema = z.object({ password: z.string().min(1).max(200), code: z.string().trim().max(40).optional() });
export type Proof = z.infer<typeof proofSchema>;

// ---- Reports
const figures = { appointments: count, came: count, noShow: count, visits: count, patients: count, registered: count, revenue: money.nullable(), collected: money.nullable(), expenses: money.nullable() };
export const appointmentsReportSchema = z.object({
  onlyMine: z.boolean(), total: count, came: count, noShow: count, cancelled: count, ahead: count, unknown: count, online: count, walkIns: count,
  byPractitioner: z.array(z.object({ name: z.string(), total: count, came: count, noShow: count, cancelled: count, bookedMinutes: count, workingMinutes: count })),
  byService: z.array(z.object({ name: z.string(), total: count, noShow: count })),
  byWeekday: z.array(z.object({ weekday: count, total: count, noShow: count })),
});
export type AppointmentsReport = z.infer<typeof appointmentsReportSchema>;
export const patientsReportSchema = z.object({
  registered: count, online: count, seen: count, visits: count, returning: count, firstTime: count,
  bySex: z.array(z.object({ sex: z.enum(SEXES), count })),
  byAge: z.array(z.object({ from: count, to: count.nullable(), count })),
  byMonth: z.array(z.object({ month: z.string(), registered: count })),
});
export type PatientsReport = z.infer<typeof patientsReportSchema>;
export const branchesReportSchema = z.object({ rows: z.array(z.object({ ...figures, name: z.string(), closed: z.boolean() })) });
export type BranchesReport = z.infer<typeof branchesReportSchema>;
export const trendsReportSchema = z.object({ months: z.array(z.object({ ...figures, month: z.string() })) });
export type TrendsReport = z.infer<typeof trendsReportSchema>;

// ---- Activity
export const logQuerySchema = z.object({
  log: z.enum(LOG_KINDS), from: day, to: day, userId: z.uuid().nullish(), patientId: z.uuid().nullish(),
  /** First words of the action codes, with commas. */
  group: z.string().regex(/^[a-z_,]{1,200}$/).nullish(),
  cursor: z.uuid().nullish(),
});
export type LogQuery = z.infer<typeof logQuerySchema>;
export const changeEntrySchema = z.object({
  id: z.uuid(), at: z.string(), action: z.string(), actor: z.string().nullable(), actorType: z.string(), branch: z.string().nullable(), subject: z.string().nullable(), patientId: z.uuid().nullable(),
  changes: z.record(z.string(), z.unknown()),
});
export const accessEntrySchema = z.object({ id: z.uuid(), at: z.string(), purpose: z.string(), actor: z.string(), guest: z.boolean(), patient: z.string(), mrn: z.string(), patientId: z.uuid(), restricted: z.boolean() });
export const LOG_PAGES = { changes: page(changeEntrySchema), records: page(accessEntrySchema) };
export type ChangeEntry = z.infer<typeof changeEntrySchema>;
export type AccessEntry = z.infer<typeof accessEntrySchema>;
export const logPersonSchema = z.object({ id: z.uuid(), name: z.string() });

// ---- Support access
export const supportRequestSchema = z.object({
  id: z.uuid(), admin: z.string(), reason: z.string(), scope: z.enum(SUPPORT_SCOPES), minutes: count, createdAt: z.string(), expiresAt: z.string(), status: z.enum(SUPPORT_STATUSES),
  wasGiven: z.boolean(), answeredBy: z.string().nullable(),
});
export type SupportRequest = z.infer<typeof supportRequestSchema>;
export const supportAnswerSchema = z.object({ answer: z.enum(['give', 'refuse', 'end']) });
export const supportCodeSchema = z.object({ code: z.string().min(20).max(200) });
export const supportAskSchema = z.object({ reason: z.string().trim().min(10).max(500), scope: z.enum(SUPPORT_SCOPES), minutes: z.number().int().min(15).max(240) });
export type SupportAsk = z.infer<typeof supportAskSchema>;
export const supportGrantSchema = z.object({
  id: z.uuid(), clinicId: z.uuid(), clinic: z.string(), admin: z.string(), mine: z.boolean(), reason: z.string(), scope: z.enum(SUPPORT_SCOPES), minutes: count, status: z.enum(SUPPORT_STATUSES),
  expiresAt: z.string(), createdAt: z.string(), byColleague: z.boolean(),
});
export type SupportGrant = z.infer<typeof supportGrantSchema>;

// ---- Copies of the data
const copyStatus = z.enum(['queued', 'working', 'ready', 'failed', 'gone']);
export const copyRequestSchema = proofSchema.extend({ patientId: z.uuid().nullable() });
export const copySchema = z.object({
  id: z.uuid(), kind: z.enum(['clinic', 'patient']), patient: z.string().nullable(), status: copyStatus, sizeBytes: count.nullable(), createdAt: z.string(), expiresAt: z.string().nullable(), downloadedAt: z.string().nullable(),
});
export type Copy = z.infer<typeof copySchema>;
/** Where the browser fetches the file; its permission is in a cookie, for one minute. */
export interface Download { url: string }
export const backupSchema = z.object({ id: z.uuid(), status: copyStatus, sizeBytes: count.nullable(), createdAt: z.string(), downloadedAt: z.string().nullable(), rows: count }).nullable();
export type Backup = z.infer<typeof backupSchema>;
export const clinicDeleteSchema = proofSchema.extend({ slug: z.string().max(60), sha256: z.string().regex(/^[0-9a-f]{64}$/), reason: z.string().trim().min(3).max(500) });
export type ClinicDelete = z.infer<typeof clinicDeleteSchema>;

// ---- News and packs
export const newsSchema = z.object({ id: z.uuid(), title: z.string(), body: z.string(), important: z.boolean(), version: count });
export type News = z.infer<typeof newsSchema>;
export const packNewsSchema = z.object({ category: z.string(), name: z.string(), group: z.string(), durationMin: count });
export type PackNews = z.infer<typeof packNewsSchema>;
export const packAdoptSchema = z.object({ names: z.array(z.string().max(120)).min(1).max(100) });

// ---- Console
export const subscriptionPaymentInputSchema = z.object({
  /** Negative: takes back a mistake. */
  amount: z.string().regex(/^-?\d{1,9}(\.\d{1,2})?$/).refine((v) => Number(v) !== 0), currency: z.string().regex(/^[A-Z]{3}$/), paidOn: day, paidUntil: day, reference: z.string().trim().max(120).nullish(),
});
export type SubscriptionPaymentInput = z.infer<typeof subscriptionPaymentInputSchema>;
export const subscriptionPaymentSchema = z.object({
  id: z.uuid(), amount: money, currency: z.string(), paidOn: z.string(), paidUntil: z.string(), reference: z.string().nullable(), admin: z.string().nullable(), createdAt: z.string(),
});
export type SubscriptionPayment = z.infer<typeof subscriptionPaymentSchema>;
export const usageFields = {
  branches: count, maxBranches: count, staff: count, maxStaff: count, storageMb: count, maxStorageMb: count, patients: count, appointments: count, emails: count, lastUsedAt: z.string().nullable(),
};
export const usageSchema = z.object({ ...usageFields, id: z.uuid(), name: z.string(), status: z.enum(TENANT_STATUSES), plan: z.string() });
export type Usage = z.infer<typeof usageSchema>;
export const announcementInputSchema = z.object({
  title: z.string().trim().min(3).max(120), body: z.string().trim().min(3).max(1000), important: z.boolean(), ownersOnly: z.boolean(), startsAt: z.iso.datetime({ offset: true }), endsAt: z.iso.datetime({ offset: true }),
});
export type AnnouncementInput = z.infer<typeof announcementInputSchema>;
export const announcementUpdateSchema = announcementInputSchema.extend({ version });
export const announcementSchema = z.object({ id: z.uuid(), title: z.string(), body: z.string(), important: z.boolean(), ownersOnly: z.boolean(), startsAt: z.string(), endsAt: z.string(), version: count });
export type Announcement = z.infer<typeof announcementSchema>;
const packService = z.object({ group: z.string().trim().min(1).max(120), name: z.string().trim().min(1).max(120), durationMin: z.number().int().min(5).max(480) });
export const categoryInputSchema = z.object({ name: z.string().trim().min(2).max(120), feature: z.enum(FEATURES).nullable(), position: z.number().int().min(0).max(1000), isActive: z.boolean(), services: z.array(packService).max(200) });
export type CategoryInput = z.infer<typeof categoryInputSchema>;
export const categoryCreateSchema = categoryInputSchema.extend({ code: z.string().regex(/^[a-z_]{2,40}$/) });
export const categoryUpdateSchema = categoryInputSchema.extend({ version });
export const categorySchema = categoryInputSchema.extend({ code: z.string(), version: count, clinics: count, templates: z.array(z.string()) });
export type Category = z.infer<typeof categorySchema>;
export const medicineInputSchema = z.object({
  genericName: z.string().trim().min(2).max(200), strength: z.string().trim().max(80).nullable(), form: z.string().trim().min(2).max(80), allergyGroups: z.array(z.string().max(60)).max(20), prescriptionOnly: z.boolean(), isActive: z.boolean(),
});
export type CatalogueMedicineInput = z.infer<typeof medicineInputSchema>;
export const medicineCreateSchema = medicineInputSchema.extend({ code: z.string().regex(/^[a-z0-9][a-z0-9-]{1,118}$/) });
export const medicineUpdateSchema = medicineInputSchema.extend({ version });
export const medicineQuerySchema = z.object({ q: z.string().trim().max(100).optional(), cursor: z.string().max(120).optional() });
export const medicinePageSchema = z.object({
  items: z.array(z.object({ code: z.string(), genericName: z.string(), strength: z.string().nullable(), form: z.string(), allergyGroups: z.array(z.string()), prescriptionOnly: z.boolean(), isActive: z.boolean(), version: count, edited: z.boolean() })),
  nextCursor: z.string().nullable(), groups: z.array(z.string()),
});
export type MedicinePage = z.infer<typeof medicinePageSchema>;
export const operationsSchema = z.object({
  migrations: z.array(z.object({ version: z.string(), name: z.string(), appliedAt: z.string() })),
  lastRun: z.object({ at: z.string(), files: count.nullable(), failed: z.boolean() }).nullable(),
  jobs: z.array(z.object({ name: z.string(), okAt: z.string().nullable(), failedAt: z.string().nullable(), error: z.string().nullable(), failures: count })),
  waiting: z.object({ events: count, emails: count, failedEmails: count, retries: count, copies: count }),
  storage: z.object({ database: count, files: count, fileCount: count, unused: count, copies: count }),
  deletions: z.array(z.object({ id: z.uuid(), name: z.string(), slug: z.string(), demo: z.boolean(), reason: z.string(), admin: z.string().nullable(), deletedAt: z.string(), backup: z.boolean() })),
});
export type Operations = z.infer<typeof operationsSchema>;
