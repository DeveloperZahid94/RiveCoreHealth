import type { ImportKind } from '@rivecore/domain';

export const KIND_TEXT: Record<ImportKind, { label: string; hint: string }> = {
  patients: { label: 'staff.import.patients', hint: 'staff.import.patientsHint' },
  suppliers: { label: 'staff.import.suppliers', hint: 'staff.import.suppliersHint' },
  services: { label: 'staff.import.services', hint: 'staff.import.servicesHint' },
  items: { label: 'staff.import.items', hint: 'staff.import.itemsHint' },
  stock: { label: 'staff.import.stock', hint: 'staff.import.stockHint' },
  balances: { label: 'staff.import.balances', hint: 'staff.import.balancesHint' },
};
/** What stops a row, by the server's code. */
const PROBLEM: Record<string, string> = {
  invalid_input: 'staff.import.problem.invalid',
  possible_duplicate: 'staff.import.problem.duplicate',
  duplicate: 'staff.import.problem.nameTaken',
  number_taken: 'staff.import.problem.numberTaken',
  number_used: 'staff.import.problem.numberTaken',
  identifier_taken: 'staff.import.problem.identifierTaken',
  tax_unknown: 'staff.import.problem.taxUnknown',
  item_unknown: 'staff.import.problem.itemUnknown',
  item_unclear: 'staff.import.problem.itemUnclear',
  patient_unknown: 'staff.import.problem.patientUnknown',
  batch_missing: 'staff.import.problem.batchMissing',
  batch_expired: 'staff.import.problem.batchExpired',
};
export const problemText = (code: string) => PROBLEM[code] ?? 'staff.import.problem.other';
