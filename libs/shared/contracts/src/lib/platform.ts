import { z } from 'zod';
import { usageFields } from './administration';
import { FEATURES, PLATFORM_ROLES, TENANT_STATUSES, THEMES } from './codes';
import { firstSignInSchema } from './setup';

const name = z.string().trim().min(2).max(120);
const limit = z.number().int().min(1).max(10_000_000);
const code = z.string().regex(/^[a-z_]{2,40}$/, 'Use small letters and _ only');
const page = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), nextCursor: z.uuid().nullable() });

export const pageQuerySchema = z.object({ cursor: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(25) });

export const platformMeSchema = z.object({ id: z.uuid(), email: z.string(), fullName: z.string(), role: z.enum(PLATFORM_ROLES) });
export type PlatformMe = z.infer<typeof platformMeSchema>;

export const overviewSchema = z.object({
  byStatus: z.partialRecord(z.enum(TENANT_STATUSES), z.number().int()),
  demos: z.number().int(),
  trialsEnding: z.array(z.object({ id: z.uuid(), name: z.string(), trialEndsAt: z.string() })),
  nextSteps: z.array(z.object({ id: z.uuid(), name: z.string(), status: z.enum(TENANT_STATUSES), next: z.enum(TENANT_STATUSES), at: z.string() })),
  failingJobs: z.number().int(), ticketsOpen: z.number().int(),
  supportWaiting: z.number().int(),
});
export type Overview = z.infer<typeof overviewSchema>;

export const referenceSchema = z.object({
  features: z.array(z.object({ code: z.enum(FEATURES), name: z.string(), requires: z.enum(FEATURES).nullable() })),
  categories: z.array(z.object({ code: z.string(), name: z.string(), feature: z.enum(FEATURES).nullable() })),
});
export type Reference = z.infer<typeof referenceSchema>;

// ---- Plans
export const planInputSchema = z.object({
  name,
  maxBranches: limit,
  maxStaff: limit,
  maxStorageMb: limit,
  isActive: z.boolean(),
  features: z.array(z.enum(FEATURES)),
});
export type PlanInput = z.infer<typeof planInputSchema>;
export const planCreateSchema = planInputSchema.extend({ code });
export const planUpdateSchema = planInputSchema.extend({ version: z.number().int().positive() });
export const planSchema = planUpdateSchema.extend({ code: z.string(), clinics: z.number().int() });
export type Plan = z.infer<typeof planSchema>;

// ---- Clinics
export const clinicListQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(TENANT_STATUSES).optional(),
});
export const clinicListSchema = page(
  z.object({
    id: z.uuid(), name: z.string(), slug: z.string(), status: z.enum(TENANT_STATUSES),
    plan: z.string(), isDemo: z.boolean(), categories: z.array(z.string()), createdAt: z.string(),
  }),
);
export type ClinicList = z.infer<typeof clinicListSchema>;

export const clinicOnboardSchema = z.object({
  name,
  slug: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/, 'Use 3 to 50 small letters, digits and dashes'),
  categories: z.array(z.string().max(40)).min(1),
  planCode: z.string().max(40),
  trialDays: z.number().int().min(0).max(365),
  currency: z.string().regex(/^[A-Z]{3}$/),
  theme: z.enum(THEMES),
  branchName: name,
  timezone: z.string().min(1).max(64),
  ownerName: z.string().trim().min(1).max(120),
  ownerEmail: z.email().max(254),
  firstSignIn: firstSignInSchema,
  /** Filled with invented people and removed after 30 days. */
  demo: z.boolean().default(false),
});
export type ClinicOnboard = z.input<typeof clinicOnboardSchema>;

const overrides = z.object({ maxBranches: limit.nullable(), maxStaff: limit.nullable(), maxStorageMb: limit.nullable() });
export const clinicProfileSchema = z.object({
  version: z.number().int().positive(),
  name,
  theme: z.enum(THEMES),
  categories: z.array(z.string().max(40)).min(1),
});
export const clinicSubscriptionSchema = overrides.extend({
  version: z.number().int().positive(),
  planCode: z.string().max(40),
  trialEndsAt: z.iso.datetime({ offset: true }).nullable(),
  /** The last paid day; empty: no end agreed. */
  paidUntil: z.iso.date().nullable(),
  /** Modules that differ from the plan. */
  features: z.partialRecord(z.enum(FEATURES), z.boolean()),
});
export const clinicStatusSchema = z.object({ status: z.enum(TENANT_STATUSES), reason: z.string().trim().min(3).max(500) });

export const clinicDetailSchema = z.object({
  id: z.uuid(), name: z.string(), slug: z.string(), status: z.enum(TENANT_STATUSES), statusReason: z.string().nullable(),
  statusChangedAt: z.string(), planCode: z.string(), trialEndsAt: z.string().nullable(), paidUntil: z.string().nullable(), currency: z.string(), theme: z.string(), /** null: the first that fits. */ siteTemplate: z.string().nullable(),
  isDemo: z.boolean(), demoEndsAt: z.string().nullable(), supportBy: z.enum(['owner', 'platform']), nextStep: z.object({ status: z.enum(TENANT_STATUSES), at: z.string() }).nullable(),
  createdAt: z.string(), version: z.number().int(), overrides, categories: z.array(z.string()),
  featureOverrides: z.partialRecord(z.enum(FEATURES), z.boolean()),
  usage: z.object(usageFields),
  owners: z.array(z.object({
    id: z.uuid(), fullName: z.string(), email: z.string(), status: z.enum(['invited', 'active', 'disabled']), lastSignInAt: z.string().nullable(),
    /** Has not chosen an own password yet. */ temporaryUntil: z.string().nullable(),
  })),
});
export type ClinicDetail = z.infer<typeof clinicDetailSchema>;

/** `emailSent` false: the clinic or person exists, but the message could not be sent; send it again. */
export interface Invited {
  id: string;
  emailSent: boolean;
}

// ---- Platform team
export const adminInviteSchema = z.object({ email: z.email().max(254), fullName: z.string().trim().min(1).max(120), role: z.enum(PLATFORM_ROLES) });
export const adminUpdateSchema = z.object({ version: z.number().int().positive(), role: z.enum(PLATFORM_ROLES), enabled: z.boolean() });
export const adminSchema = z.object({
  id: z.uuid(), email: z.string(), fullName: z.string(), role: z.enum(PLATFORM_ROLES), status: z.enum(['invited', 'active', 'disabled']),
  version: z.number().int(), twoStep: z.boolean(), lastSignInAt: z.string().nullable(), sessions: z.number().int(),
});
export type Admin = z.infer<typeof adminSchema>;

export const auditQuerySchema = pageQuerySchema.extend({ clinic: z.uuid().optional() });
export const auditListSchema = page(
  z.object({ id: z.uuid(), at: z.string(), action: z.string(), admin: z.string().nullable(), clinic: z.string().nullable(), reason: z.string().nullable() }),
);
export type AuditList = z.infer<typeof auditListSchema>;
