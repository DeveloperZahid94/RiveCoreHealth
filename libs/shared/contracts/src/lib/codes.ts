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

export const FEATURES = ['appointments', 'emr', 'dental', 'inventory', 'pharmacy', 'billing', 'portal', 'reports'] as const;
export type Feature = (typeof FEATURES)[number];

export const TENANT_STATUSES = ['trial', 'active', 'past_due', 'read_only', 'suspended', 'closed'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];
