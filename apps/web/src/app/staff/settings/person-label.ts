import type { ModuleCode, Person } from '@rivecore/contracts';

export const PERSON_LABEL: Record<Person['status'], string> = { invited: 'staff.person.statusInvited', active: 'staff.person.statusActive', disabled: 'staff.person.statusDisabled' };

export const MODULE_LABEL: Record<ModuleCode, string> = {
  patients: 'staff.module.patients',
  appointments: 'staff.module.appointments',
  preparation: 'staff.module.preparation',
  visits: 'staff.module.visits',
  billing: 'staff.module.billing',
  pharmacy: 'staff.module.pharmacy',
  stock: 'staff.module.stock',
  expenses: 'staff.module.expenses',
  reports: 'staff.module.reports',
  attendance: 'staff.module.attendance',
  payroll: 'staff.module.payroll',
  settings: 'staff.module.settings',
};
/** What somebody with this module can open. */
export const MODULE_TEXT: Record<ModuleCode, string> = {
  patients: 'staff.module.patientsText',
  appointments: 'staff.module.appointmentsText',
  preparation: 'staff.module.preparationText',
  visits: 'staff.module.visitsText',
  billing: 'staff.module.billingText',
  pharmacy: 'staff.module.pharmacyText',
  stock: 'staff.module.stockText',
  expenses: 'staff.module.expensesText',
  reports: 'staff.module.reportsText',
  attendance: 'staff.module.attendanceText',
  payroll: 'staff.module.payrollText',
  settings: 'staff.module.settingsText',
};
