import type { ExpenseCategory, InvoiceStatus } from '@rivecore/contracts';
import type { IconName } from '@rivecore/ui';

/** Never by colour alone (U-5). */
export const INVOICE_STATUS: Record<InvoiceStatus, { label: string; icon: IconName; badge: string }> = {
  draft: { label: 'staff.bill.status.draft', icon: 'file', badge: '' },
  void: { label: 'staff.bill.status.void', icon: 'close', badge: '' },
  issued: { label: 'staff.bill.status.issued', icon: 'clock', badge: 'rc-badge-warning' },
  partly_paid: { label: 'staff.bill.status.partlyPaid', icon: 'clock', badge: 'rc-badge-warning' },
  paid: { label: 'staff.bill.status.paid', icon: 'check', badge: 'rc-badge-success' },
  credited: { label: 'staff.bill.status.credited', icon: 'back', badge: '' },
};
export const EXPENSE_LABEL: Record<ExpenseCategory, string> = {
  rent: 'staff.expense.rent', salaries: 'staff.expense.salaries', utilities: 'staff.expense.utilities', supplies: 'staff.expense.supplies', other: 'staff.expense.other',
};
