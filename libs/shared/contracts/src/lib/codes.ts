/** The same codes as db/seed/R__10_reference_data.sql; codes.spec.ts compares them. */
export const PERMISSIONS = [
  'branch.all', 'settings.manage', 'staff.manage',
  'patient.view', 'patient.manage', 'patient.merge',
  'appointment.manage', 'appointment.overbook',
  'emr.view', 'emr.vitals', 'emr.write', 'emr.sign', 'rx.write', 'rx.view',
  'pharmacy.dispense', 'inventory.view', 'inventory.manage', 'inventory.adjust',
  'billing.view', 'billing.create', 'billing.collect', 'billing.discount', 'billing.refund', 'expense.manage', 'attendance.manage', 'payroll.manage',
  'report.operations', 'report.own', 'report.finance', 'report.stock', 'audit.view',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = [
  'owner', 'admin', 'branch_manager', 'doctor', 'nurse', 'receptionist', 'pharmacist', 'inventory_manager', 'cashier', 'accountant',
] as const;
export type Role = (typeof ROLES)[number];

/** What one person sees: a role brings its modules, the clinic takes one away or adds one. */
export const MODULES = ['patients', 'appointments', 'preparation', 'visits', 'billing', 'pharmacy', 'stock', 'expenses', 'reports', 'attendance', 'payroll', 'settings'] as const;
export type ModuleCode = (typeof MODULES)[number];

export const ROOM_KINDS = ['consultation', 'dental_chair', 'procedure'] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];
export const PAYMENT_KINDS = ['cash', 'card', 'transfer', 'other'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
/** Documents that are numbered without gaps. */
export const NUMBER_KINDS = ['patient', 'prescription', 'invoice', 'receipt', 'credit_note', 'purchase_order'] as const;
export type NumberKind = (typeof NUMBER_KINDS)[number];

/** From the amounts, except the first two. `credited`: taken back in full. */
export const INVOICE_STATUSES = ['draft', 'void', 'issued', 'partly_paid', 'paid', 'credited'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
/** Reports that can be saved as a file. */
export const REPORT_KINDS = ['revenue', 'collections', 'outstanding', 'profit', 'prescriptions', 'stock', 'expiry', 'movement', 'purchases', 'pharmacy', 'controlled', 'appointments', 'patients', 'branches', 'trends', 'expenses', 'attendance', 'team_attendance', 'salaries'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const SEXES = ['female', 'male', 'other', 'unknown'] as const;
export type Sex = (typeof SEXES)[number];
export const PATIENT_STATUSES = ['active', 'inactive', 'deceased'] as const;
export type PatientStatus = (typeof PATIENT_STATUSES)[number];
export const IDENTIFIER_KINDS = ['national_id', 'passport', 'insurance', 'other'] as const;
export type IdentifierKind = (typeof IDENTIFIER_KINDS)[number];
/** `allergy` and `alert` are shown to everyone who sees the patient; the others are clinical. */
export const HEALTH_KINDS = ['allergy', 'alert', 'condition', 'medication', 'surgery', 'family', 'social'] as const;
export type HealthKind = (typeof HEALTH_KINDS)[number];
export const SEVERITIES = ['mild', 'moderate', 'severe', 'unknown'] as const;
export type Severity = (typeof SEVERITIES)[number];
/** The first four are clinical: only people who read clinical records see them. */
export const DOCUMENT_CATEGORIES = ['clinical', 'lab_result', 'imaging', 'referral', 'consent', 'identification', 'insurance', 'other'] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];
export const CONSENT_KINDS = ['treatment', 'data_processing', 'marketing', 'photography'] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];

/** `held` and `expired` belong to online booking (Phase 9). */
export const APPOINTMENT_STATUSES = ['held', 'expired', 'booked', 'confirmed', 'checked_in', 'in_consultation', 'completed', 'cancelled', 'no_show'] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export const TICKET_STATUSES = ['waiting', 'called', 'skipped', 'in_consultation', 'done', 'left'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const QUEUE_ACTIONS = ['call', 'skip', 'return', 'start', 'done', 'leave', 'undo'] as const;
export type QueueAction = (typeof QUEUE_ACTIONS)[number];

/** The types of a question in a visit template. */
export const FIELD_TYPES = ['text', 'long', 'number', 'choice', 'yes_no', 'date'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const LETTER_KINDS = ['certificate', 'referral'] as const;
export type LetterKind = (typeof LETTER_KINDS)[number];
/** `expired` is worked out from the last valid day; the others are stored. */
export const PRESCRIPTION_STATUSES = ['draft', 'issued', 'partly_dispensed', 'dispensed', 'cancelled', 'expired'] as const;
export type PrescriptionStatus = (typeof PRESCRIPTION_STATUSES)[number];
export const ROUTES = ['oral', 'sublingual', 'mouthwash', 'topical', 'inhaled', 'nasal', 'eye', 'ear', 'rectal', 'vaginal', 'injection'] as const;
export type Route = (typeof ROUTES)[number];
export const FREQUENCIES = ['once_daily', 'twice_daily', 'three_daily', 'four_daily', 'every_4_hours', 'every_6_hours', 'every_8_hours', 'at_night', 'alternate_days', 'weekly', 'as_needed', 'single_dose'] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export const LOCATION_KINDS = ['pharmacy', 'store', 'room'] as const;
export type LocationKind = (typeof LOCATION_KINDS)[number];
export const STOCK_DOCUMENT_KINDS = ['receipt', 'transfer', 'adjustment', 'supplier_return', 'patient_return'] as const;
export type StockDocumentKind = (typeof STOCK_DOCUMENT_KINDS)[number];
export const STOCK_MOVES = ['receipt', 'dispense', 'sale', 'patient_return', 'transfer_out', 'transfer_in', 'adjustment', 'supplier_return'] as const;
export type StockMove = (typeof STOCK_MOVES)[number];
/** "count": the quantity is what was counted. The others: what goes away. */
export const ADJUST_REASONS = ['count', 'used', 'damaged', 'expired', 'lost'] as const;
export type AdjustReason = (typeof ADJUST_REASONS)[number];
export const ORDER_STATUSES = ['draft', 'approved', 'sent', 'partly_received', 'received', 'closed', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ITEM_KINDS = ['medicine', 'consumable', 'material', 'retail'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const NUMBERINGS = ['fdi', 'universal'] as const;
export const TOOTH_SURFACES = ['M', 'O', 'D', 'B', 'L'] as const;
/** What a service can leave on the tooth chart: codes of emr.dental_conditions that are treatments. */
export const CHART_TREATMENTS = ['filling', 'sealant', 'root_canal', 'crown', 'veneer', 'extracted', 'bridge', 'implant'] as const;
export type ChartTreatment = (typeof CHART_TREATMENTS)[number];
export const PLAN_STATUSES = ['draft', 'presented', 'accepted', 'in_progress', 'completed', 'declined', 'stopped', 'replaced'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];
export const PLAN_ACTIONS = ['present', 'reopen', 'accept', 'decline', 'stop', 'void', 'revise'] as const;
export type PlanAction = (typeof PLAN_ACTIONS)[number];

export const FEATURES = ['appointments', 'emr', 'dental', 'inventory', 'pharmacy', 'billing', 'portal', 'reports', 'expenses', 'attendance', 'payroll'] as const;
export type Feature = (typeof FEATURES)[number];

/** What was changed, or which records were opened. */
export const LOG_KINDS = ['changes', 'records'] as const;
export type LogKind = (typeof LOG_KINDS)[number];
/** `records`: also patients. A support guest can only look. */
export const SUPPORT_SCOPES = ['setup', 'records'] as const;
export type SupportScope = (typeof SUPPORT_SCOPES)[number];
/** 'person': a Super Admin sees what one person sees, without asking first. */
export const GRANT_SCOPES = [...SUPPORT_SCOPES, 'person'] as const;
export type GrantScope = (typeof GRANT_SCOPES)[number];
export const SUPPORT_STATUSES = ['asked', 'given', 'refused', 'ended'] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];
export const TENANT_STATUSES = ['trial', 'active', 'past_due', 'read_only', 'suspended', 'closed'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const PLATFORM_ROLES = ['super_admin', 'support', 'billing'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

/** The curated looks a clinic can have; colours are in libs/web/ui/src/styles/_tokens.scss. */
/** Who a portal account books for (docs 5.5). */
export const PORTAL_RELATIONS = ['self', 'child', 'parent', 'partner', 'other'] as const;
export type PortalRelation = (typeof PORTAL_RELATIONS)[number];
export const PORTAL_LINK_ACTIONS = ['confirm', 'reviewed', 'end'] as const;
export type PortalLinkAction = (typeof PORTAL_LINK_ACTIONS)[number];

export const THEMES = ['teal', 'indigo', 'forest'] as const;
export type Theme = (typeof THEMES)[number];

/** Pages a clinic's website can be made with, and their colours (docs 5.11): apps/web/src/app/portal/site. */
export const SITE_DESIGNS = ['smile', 'simple'] as const;
export type SiteDesign = (typeof SITE_DESIGNS)[number];
export const SITE_LOOKS = ['pearl', 'midnight', 'mint', 'rose'] as const;
export type SiteLook = (typeof SITE_LOOKS)[number];
/** The words of a website and how long each may be. */
export const SITE_TEXTS = {
  headline: 70, intro: 200, treatmentsTitle: 50, techTitle: 50, techText: 300, smileTitle: 50, smileText: 200, promise1Title: 40, promise1Text: 160, promise2Title: 40, promise2Text: 160, promise3Title: 40, promise3Text: 160,
  workTitle: 50, workText: 200, aboutTitle: 50, aboutText: 900, teamTitle: 50, contactTitle: 50, contactText: 200, closing: 70, closingText: 100,
} as const;
export type SiteText = keyof typeof SITE_TEXTS;
/** The parts of a website under its first screen, in the order they start with. A clinic turns them off, moves them and puts its own between them. */
export const SITE_SECTIONS = ['treatments', 'technology', 'work', 'change', 'promises', 'about', 'team', 'reviews', 'contact', 'closing'] as const;
export type SiteSectionKey = (typeof SITE_SECTIONS)[number];
/** The simple design has only these of them. */
export const SIMPLE_SECTIONS: readonly SiteSectionKey[] = ['treatments', 'work', 'about', 'team', 'reviews', 'contact'];
/** Parts that a clinic adds itself: a picture with text, a gallery, questions with answers. */
export const SITE_BLOCKS = ['story', 'gallery', 'faq'] as const;
export type SiteBlockKind = (typeof SITE_BLOCKS)[number];
/** Places for a picture of the clinic instead of the template's. A treatment has the place of its id. */
export const SITE_PLACES = ['hero', 'technology', 'before', 'after', 'about', 'promise1', 'promise2', 'promise3'] as const;
/** The clinic's photos and videos of its work, and how large a video may be. */
export const SITE_WORK_MAX = 40, SITE_VIDEO_MB = 60;
export type SitePlace = (typeof SITE_PLACES)[number];

export interface SiteSection { id: string; on: boolean }
/** The parts in the clinic's order. New ones of the design, which it has not seen yet, stand where the design has them. */
export function siteSections(saved: readonly SiteSection[], blocks: readonly { id: string }[], known: readonly string[] = SITE_SECTIONS): SiteSection[] {
  const all = [...known, ...blocks.map((b) => b.id)], kept = saved.filter((s, i) => all.includes(s.id) && saved.findIndex((x) => x.id === s.id) === i);
  for (const id of all) {
    if (kept.some((s) => s.id === id)) continue;
    const before = known.slice(0, Math.max(0, known.indexOf(id))).reverse().find((k) => kept.some((s) => s.id === k));
    kept.splice(before ? kept.findIndex((s) => s.id === before) + 1 : known.includes(id) ? 0 : kept.length, 0, { id, on: true });
  }
  return kept;
}


/** How a prescription looks on paper: libs/web/paper. */
export const RX_DESIGNS = ['classic', 'wave', 'column', 'ribbon', 'elegant', 'fresh'] as const;
export type RxDesign = (typeof RX_DESIGNS)[number];
export const RX_COLORS_LIST = ['teal', 'ocean', 'violet', 'rose', 'forest', 'gold'] as const;
export type RxColor = (typeof RX_COLORS_LIST)[number];

/** People who sign in with a password. Patients use a code by email (Phase 9). */
export type AuthRealm = 'staff' | 'platform';
export const PASSWORD_MIN = 12;

/** Services a clinic can send with, set by the Super Admin (docs 2.12). */
export const EMAIL_PROVIDERS = ['platform', 'brevo', 'sendgrid', 'mailgun', 'postmark', 'resend', 'smtp'] as const;
export type EmailProvider = (typeof EMAIL_PROVIDERS)[number];
export const WHATSAPP_PROVIDERS = ['meta', 'twilio'] as const;
export type WhatsappProvider = (typeof WHATSAPP_PROVIDERS)[number];
export const CHANNELS = ['email', 'whatsapp'] as const;
export type Channel = (typeof CHANNELS)[number];
/** The messages to patients. */
export const PATIENT_MESSAGES = ['booked', 'confirmed', 'moved', 'cancelled', 'requested', 'reminder', 'recall'] as const;
export type PatientMessage = (typeof PATIENT_MESSAGES)[number];
