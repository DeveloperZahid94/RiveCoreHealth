import { z } from 'zod';
import { FEATURES, PERMISSIONS, ROLES, TENANT_STATUSES } from './codes';

/** Where a page of a list starts: 25 rows each. */
export const offset = z.coerce.number().int().min(0).max(10_000_000).default(0);
/** One page, and how many rows there are in all. */
export const pageOf = <T extends z.ZodType>(row: T) => z.object({ rows: z.array(row), total: z.number().int() });
export const optionalText = (max: number) =>
  z.string().trim().max(max).nullish().transform((v) => v || null);

/** app.tenant_get: the signed-in person's clinic, modules and permissions. */
export const clinicSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  status: z.enum(TENANT_STATUSES),
  currency: z.string(),
  locale: z.string(),
  theme: z.string(),
  trialEndsAt: z.string().nullable(),
  isDemo: z.boolean(),
  /** What the calendar does next with the subscription. Only for people who manage the clinic. */
  nextStep: z.object({ status: z.enum(TENANT_STATUSES), at: z.string() }).nullable(),
  /** Set for a support guest of RiveCoreHealth: can only look, until then. */
  supportUntil: z.string().nullable(),
  /** Has a website that anybody can open. */
  website: z.boolean(),
  /** The Super Admin has set up WhatsApp for this clinic. */
  whatsapp: z.boolean(),
  /** Sign out after this long without activity. */
  idleMinutes: z.number().int(),
  /** The owner has put the first-run checklist away. */
  setupDone: z.boolean(),
  features: z.array(z.enum(FEATURES)),
  user: z.object({
    id: z.uuid(),
    fullName: z.string(),
    email: z.string(),
    roles: z.array(z.enum(ROLES)),
    permissions: z.array(z.enum(PERMISSIONS)),
  }),
});
export type Clinic = z.infer<typeof clinicSchema>;

/** app.branch_list */
export const branchSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  timezone: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  /** Can be booked online. */
  portalOpen: z.boolean(),
  version: z.number().int(),
});
export type Branch = z.infer<typeof branchSchema>;

export const optionalEmail = z.union([z.literal('').transform(() => null), z.email().max(254)]).nullish().transform((v) => v ?? null);

/** app.branch_save */
export const branchInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  timezone: z.string().min(1).max(64),
  phone: optionalText(40),
  email: optionalEmail,
  address: optionalText(500),
  /** Left out: stays as it is. */
  portalOpen: z.boolean().optional(),
});
export type BranchInput = z.infer<typeof branchInputSchema>;
export const branchUpdateSchema = branchInputSchema.extend({ version: z.number().int().positive() });

export const savedSchema = z.object({ id: z.uuid(), version: z.number().int() });
export type Saved = z.infer<typeof savedSchema>;
