/** The same codes as db/seed/R__10_reference_data.sql; codes.spec.ts compares them. */
export const PERMISSIONS = [
  'branch.all', 'settings.manage', 'staff.manage',
  'patient.view', 'patient.manage', 'patient.merge',
  'appointment.manage', 'appointment.overbook',
  'emr.view', 'emr.vitals', 'emr.write', 'emr.sign', 'rx.write', 'rx.view',
  'pharmacy.dispense', 'inventory.view', 'inventory.manage', 'inventory.adjust',
  'billing.create', 'billing.collect', 'billing.discount', 'billing.refund',
  'report.operations', 'report.own', 'report.finance', 'audit.view',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = [
  'owner', 'admin', 'branch_manager', 'doctor', 'nurse', 'receptionist', 'pharmacist', 'inventory_manager', 'cashier', 'accountant',
] as const;
export type Role = (typeof ROLES)[number];

export const ROOM_KINDS = ['consultation', 'dental_chair', 'procedure'] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];
export const PAYMENT_KINDS = ['cash', 'card', 'transfer', 'other'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
/** Documents that are numbered without gaps. */
export const NUMBER_KINDS = ['patient', 'invoice', 'receipt', 'purchase_order'] as const;
export type NumberKind = (typeof NUMBER_KINDS)[number];

export const FEATURES = ['appointments', 'emr', 'dental', 'inventory', 'pharmacy', 'billing', 'portal', 'reports'] as const;
export type Feature = (typeof FEATURES)[number];

export const TENANT_STATUSES = ['trial', 'active', 'past_due', 'read_only', 'suspended', 'closed'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const PLATFORM_ROLES = ['super_admin', 'support', 'billing'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

/** The curated looks a clinic can have; colours are in libs/web/ui/src/styles/_tokens.scss. */
export const THEMES = ['teal', 'indigo', 'forest'] as const;
export type Theme = (typeof THEMES)[number];

/** People who sign in with a password. Patients use a code by email (Phase 9). */
export type AuthRealm = 'staff' | 'platform';
export const PASSWORD_MIN = 12;
