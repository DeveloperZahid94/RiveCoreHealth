import type { ExpenseLine } from '@rivecore/contracts';
import type { IconName } from '@rivecore/ui';

/** Never by colour alone (U-5). */
export const EXPENSE_STATUS: Record<ExpenseLine['status'], { label: string; icon: IconName; badge: string }> = {
  paid: { label: 'staff.expense.status.paid', icon: 'check', badge: 'rc-badge-success' },
  partly_paid: { label: 'staff.expense.status.partlyPaid', icon: 'clock', badge: 'rc-badge-warning' },
  open: { label: 'staff.expense.status.open', icon: 'clock', badge: 'rc-badge-warning' },
  overdue: { label: 'staff.expense.status.overdue', icon: 'alert', badge: 'rc-badge-danger' },
  reversed: { label: 'staff.expense.status.reversed', icon: 'back', badge: '' },
};
