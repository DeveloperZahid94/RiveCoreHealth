import { z } from 'zod';
import { branchSchema, optionalEmail, optionalText } from './clinic';
import { CHART_TREATMENTS, MODULES, NUMBERINGS, NUMBER_KINDS, PAYMENT_KINDS, ROLES, ROOM_KINDS, THEMES } from './codes';
import { bookingQuestionsSchema } from './questions';
import { rxPaperSchema } from './rx';
import { siteSettingsInput, siteSettingsSchema } from './sites';
import { attendanceSettingsSchema } from './team';

/** Clinic setup: settings, hours, rooms, services, staff and schedules (docs 1.4, CS-1 to CS-9). */

const version = z.number().int().positive();
const label = (max: number, min = 1) => z.string().trim().min(min).max(max);
const day = z.iso.date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00');
const weekday = z.number().int().min(1).max(7);
/** Decimal text, never a number (F-1). Empty means "not set". */
const price = z.union([z.literal('').transform(() => null), z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, 'Enter an amount like 25 or 25.50')]).nullable();
const inOrder = (p: { from: string; to: string }) => p.to > p.from;
const orderProblem = { path: ['to'], message: 'The end must be after the start' };

/** Answer to creating or changing one record. */
export const versionSchema = z.object({ version: z.number().int() });

// ---- Settings: one section per form. Print layout joins with the modules that use them.
const profile = z.object({ legalName: z.string().nullable(), taxNumber: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable(), website: z.string().nullable() });
const security = z.object({ idleMinutes: z.number().int().min(5).max(240), twoStepRoles: z.array(z.enum(ROLES)).max(ROLES.length),
  /** Signing in somewhere else signs the earlier device out. */
  oneDevice: z.boolean(),
  /** Who decides about support access: an owner, or a second person at RiveCoreHealth. */
  supportBy: z.enum(['owner', 'platform']) });
const booking = z.object({
  /** The calendar and the offered times go in these steps. */
  slotMinutes: z.union([5, 10, 15, 20, 30, 60].map((n) => z.literal(n))),
  /** Confirmations and reminders to patients. */
  emails: z.boolean(),
  /** The same by WhatsApp, to patients who agreed, where the Super Admin has set it up. */
  whatsapp: z.boolean().default(true),
  /** "Time for your next visit", a week before a recall is due. */
  recallEmails: z.boolean(),
  /** Hours before the visit. */
  reminderHours: z.array(z.number().int().min(1).max(168)).max(3),
  /** A morning email to each practitioner: how many appointments, and a link. */
  daySheet: z.boolean(),
  /** Whoever was not checked in by the end of the day did not come. */
  noShow: z.boolean(),
});

const clinical = z.object({
  /** How long after a visit it can still be entered. */
  backdateHours: z.number().int().min(1).max(720),
  /** Days in which a prescription can be handed out. */
  rxValidDays: z.number().int().min(1).max(365),
  prescriptionNote: z.string().nullable(),
});

const billing = z.object({
  /** Percent of the whole invoice that anybody may take off. More needs `billing.discount` and a reason. */
  discountLimit: z.number().min(0).max(100).multipleOf(0.5),
  /** Prices contain the tax. For new invoices only. */
  taxesIncluded: z.boolean(),
  invoiceNote: z.string().nullable(),
});

const inventory = z.object({
  /** A batch that expires within so many days is shown as expiring. */
  expiryDays: z.number().int().min(1).max(730),
  /** A morning email to pharmacists and inventory managers when something is low or out of date. */
  digest: z.boolean(),
});

/** How teeth are numbered on screen and on paper. */
const dental = z.object({ numbering: z.enum(NUMBERINGS) });

/** The patient portal (docs 5): off until the clinic opens it. */
const portal = z.object({
  open: z.boolean(),
  /** Staff answer each booking before it counts. */
  approval: z.boolean(),
  /** Show what a service costs. */
  prices: z.boolean(),
  noticeHours: z.number().int().min(0).max(168),
  daysAhead: z.number().int().min(1).max(365),
  /** Until when a patient may cancel or move a visit online. */
  cancelHours: z.number().int().min(0).max(168),
  /** Appointments of one patient on one day. */
  dailyLimit: z.number().int().min(1).max(10),
  /** From this age a child's record is no longer open to the parents. null: always open. */
  guardianAge: z.number().int().min(10).max(25).nullable(),
  policy: z.string().nullable(),
});

export const settingsInputs = {
  profile: z.object({
    version, name: label(120, 2), theme: z.enum(THEMES), legalName: optionalText(200), taxNumber: optionalText(60),
    phone: optionalText(40), email: optionalEmail, website: optionalText(200),
  }),
  security: security.extend({ version }),
  booking: booking.extend({ version }),
  clinical: clinical.extend({ version, prescriptionNote: optionalText(300) }),
  billing: billing.extend({ version, invoiceNote: optionalText(300) }),
  inventory: inventory.extend({ version }),
  dental: dental.extend({ version }),
  portal: portal.extend({ version, policy: optionalText(1000) }),
  site: siteSettingsInput.extend({ version }),
  paper: rxPaperSchema.extend({ version }),
  attendance: attendanceSettingsSchema.extend({ version }).refine(inOrder, orderProblem),
  questions: bookingQuestionsSchema.extend({ version }),
  setup: z.object({ version, done: z.boolean() }),
};
export type SettingsSection = keyof typeof settingsInputs;

export const numberFormatInputSchema = z.object({
  prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9/-]{0,10}$/, 'Use up to 10 letters, digits, - or /'),
  digits: z.number().int().min(3).max(10),
  nextValue: z.number().int().min(1).max(9_999_999_999),
});
export const taxRateInputSchema = z.object({ name: label(60), rate: z.string().regex(/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/, 'Enter a percentage from 0 to 100') });
export const taxRateUpdateSchema = z.object({ version, name: label(60), archived: z.boolean() });
export const paymentMethodInputSchema = z.object({ name: label(60), kind: z.enum(PAYMENT_KINDS) });
export const paymentMethodUpdateSchema = paymentMethodInputSchema.extend({ version, archived: z.boolean() });

export const settingsSchema = z.object({
  version: z.number().int(), name: z.string(), theme: z.enum(THEMES),
  currency: z.string(), /** Amounts were recorded: a change has to be confirmed. */ currencyInUse: z.boolean(),
  profile, security, booking, clinical, billing, inventory, dental, portal, site: siteSettingsSchema, paper: rxPaperSchema, attendance: attendanceSettingsSchema, questions: bookingQuestionsSchema,
  numbers: z.array(z.object({ kind: z.enum(NUMBER_KINDS), prefix: z.string(), digits: z.number().int(), nextValue: z.number().int() })),
  taxes: z.array(z.object({ id: z.uuid(), name: z.string(), rate: z.string(), version: z.number().int() })),
  paymentMethods: z.array(z.object({ id: z.uuid(), name: z.string(), kind: z.enum(PAYMENT_KINDS), version: z.number().int() })),
});
export type Settings = z.infer<typeof settingsSchema>;

export const currencyInputSchema = z.object({
  version, currency: z.string().refine((c) => Intl.supportedValuesOf('currency').includes(c), 'Choose a currency from the list'), confirmed: z.boolean(),
});

/** What a new clinic still has to do. Counted from the data. */
export const setupSchema = z.object({
  version: z.number().int(),
  done: z.boolean(),
  steps: z.object({ profile: z.boolean(), hours: z.boolean(), practitioner: z.boolean(), schedule: z.boolean(), prices: z.boolean(), staff: z.boolean() }),
});
export type Setup = z.infer<typeof setupSchema>;

// ---- Branches
const period = z.object({ weekday, from: time, to: time });
const holiday = z.object({ day, name: label(120) });
const room = z.object({ id: z.uuid(), name: z.string(), kind: z.enum(ROOM_KINDS), version: z.number().int() });
export const branchDetailSchema = branchSchema.extend({ hours: z.array(period), holidays: z.array(holiday), rooms: z.array(room) });
export type BranchDetail = z.infer<typeof branchDetailSchema>;
export const branchHoursSchema = z.object({ version, hours: z.array(period.refine(inOrder, orderProblem)).max(42), holidays: z.array(holiday).max(200) });
export const archiveSchema = z.object({ version });
export const roomInputSchema = z.object({ name: label(80), kind: z.enum(ROOM_KINDS) });
export const roomUpdateSchema = roomInputSchema.extend({ version, archived: z.boolean() });

// ---- Services
export const serviceInputSchema = z.object({
  name: label(120, 2), category: label(80), /** Afterwards, for cleaning up: nobody is booked in it. */ bufferMin: z.number().int().min(0).max(120).default(0), durationMin: z.number().int().min(5).max(480), price, taxRateId: z.uuid().nullable(), portalBookable: z.boolean(),
  /** What it leaves on the tooth chart. */ chartCode: z.enum(CHART_TREATMENTS).nullable().default(null),
});
export const serviceUpdateSchema = serviceInputSchema.extend({ version, archived: z.boolean() });
export const serviceSchema = z.object({
  id: z.uuid(), name: z.string(), category: z.string(), durationMin: z.number().int(), bufferMin: z.number().int(), price: z.string().nullable(), taxRateId: z.uuid().nullable(),
  portalBookable: z.boolean(), chartCode: z.enum(CHART_TREATMENTS).nullable(), version: z.number().int(), practitioners: z.number().int(),
});
export type Service = z.infer<typeof serviceSchema>;

// ---- People
export const staffReferenceSchema = z.object({
  roles: z.array(z.object({ code: z.enum(ROLES), name: z.string(), everyBranch: z.boolean() })),
  /** `roles`: those that bring the module. `mayAdd`: this person may give it to somebody whose role does not. */
  modules: z.array(z.object({ code: z.enum(MODULES), inPlan: z.boolean(), needsPatients: z.boolean(), roles: z.array(z.enum(ROLES)), mayAdd: z.boolean() })),
  specialties: z.array(z.object({ code: z.string(), name: z.string() })),
  /** How many people the plan includes. null: this person may not add anybody. */
  places: z.object({ used: z.number().int(), max: z.number().int() }).nullable(),
});
export type StaffReference = z.infer<typeof staffReferenceSchema>;

/** How the modules of a person differ from what the roles bring. */
const personModules = z.array(z.object({ code: z.enum(MODULES), on: z.boolean() })).max(MODULES.length);
export type PersonModule = z.infer<typeof personModules>[number];
const access = z.object({
  fullName: label(120), roles: z.array(z.enum(ROLES)).min(1, 'Choose at least one role'), branchIds: z.array(z.uuid()).max(500), /** Missing: as they were. */ modules: personModules.optional(),
});
/** How somebody gets in the first time: a link by email, or a password that whoever adds them hands over. */
export const firstSignInSchema = z.enum(['invitation', 'password']).default('invitation');
export const personInviteSchema = access.extend({
  email: z.email().max(254),
  firstSignIn: firstSignInSchema,
});
export type FirstSignIn = z.infer<typeof personInviteSchema>['firstSignIn'];
/** Shown once, and never kept anywhere but as a hash. */
export interface TemporaryPassword {
  password: string;
  until: string;
}
/** `emailSent` false: the person or clinic exists, but the message could not be sent; send it again. */
export type Added = { id: string } & ({ emailSent: boolean } | { temporary: TemporaryPassword });
export const personUpdateSchema = access.extend({ version });
export const personDeleteSchema = z.object({ version });
export const personEnabledSchema = z.object({ version, enabled: z.boolean() });

const ownPrice = z.array(z.object({ id: z.uuid(), price })).max(2000);
export const practitionerInputSchema = z.object({
  /** null: this person starts seeing patients. */
  version: version.nullable(),
  title: optionalText(40), registrationNo: optionalText(60), portalVisible: z.boolean(), /** For the booking page. */ about: optionalText(600), active: z.boolean(),
  specialties: z.array(z.string().max(40)).max(20),
  /** null: every service when starting, otherwise no change. */
  services: ownPrice.nullable(),
});
export type PractitionerInput = z.infer<typeof practitionerInputSchema>;

export const personSchema = z.object({
  id: z.uuid(), fullName: z.string(), email: z.string(), status: z.enum(['invited', 'active', 'disabled']), version: z.number().int(),
  roles: z.array(z.enum(ROLES)), branchIds: z.array(z.uuid()), modules: personModules, twoStep: z.boolean(), lastSignInAt: z.string().nullable(), /** Has not chosen an own password yet. */ temporaryUntil: z.string().nullable(),
  practitioner: z.object({
    id: z.uuid(), title: z.string().nullable(), registrationNo: z.string().nullable(), portalVisible: z.boolean(), about: z.string().nullable(), hasPhoto: z.boolean(), active: z.boolean(), version: z.number().int(),
    specialties: z.array(z.string()), services: z.array(z.object({ id: z.uuid(), price: z.string().nullable() })),
  }).nullable(),
});
export type Person = z.infer<typeof personSchema>;

// ---- Schedules
export const practitionerListSchema = z.array(z.object({ id: z.uuid(), userId: z.uuid(), title: z.string().nullable(), fullName: z.string(), branchIds: z.array(z.uuid()) }));
export type PractitionerItem = z.infer<typeof practitionerListSchema>[number];
const session = period.extend({ roomId: z.uuid().nullable() });
export const scheduleInputSchema = z.object({ version, branchId: z.uuid(), week: z.array(session.refine(inOrder, orderProblem)).max(42) });
export const exceptionInputSchema = z.object({
  kind: z.enum(['leave', 'extra']), branchId: z.uuid().nullable(), firstDay: day, lastDay: day, from: time.nullable(), to: time.nullable(), note: optionalText(200),
}).superRefine((e, ctx) => {
  const problem = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (e.lastDay < e.firstDay) problem('lastDay', 'The last day is before the first');
  else if (Date.parse(e.lastDay) - Date.parse(e.firstDay) > 366 * 86_400_000) problem('lastDay', 'Enter at most one year at a time');
  if (!e.from !== !e.to) problem(e.from ? 'to' : 'from', 'Enter both times, or neither for the whole day');
  if (e.from && e.to && e.to <= e.from) problem('to', 'The end must be after the start');
  if (e.kind === 'extra' && !e.branchId) problem('branchId', 'Choose the branch');
  if (e.kind === 'extra' && !e.from) problem('from', 'Enter the working time');
  if (e.kind === 'extra' && e.lastDay !== e.firstDay) problem('lastDay', 'An extra session is on one day');
});
export type ExceptionInput = z.input<typeof exceptionInputSchema>;
export const scheduleSchema = z.object({
  id: z.uuid(), version: z.number().int(),
  week: z.array(session.extend({ branchId: z.uuid() })),
  exceptions: z.array(z.object({
    id: z.uuid(), branchId: z.uuid().nullable(), kind: z.enum(['leave', 'extra']), firstDay: z.string(), lastDay: z.string(),
    from: z.string().nullable(), to: z.string().nullable(), note: z.string().nullable(),
  })),
});
export type Schedule = z.infer<typeof scheduleSchema>;
