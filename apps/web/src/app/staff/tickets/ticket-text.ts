import type { SupportTicketStatus, TicketCategory } from '@rivecore/contracts';

export const CATEGORY: Record<TicketCategory, string> = { problem: 'staff.tickets.problem', question: 'staff.tickets.question', billing: 'staff.tickets.billing', idea: 'staff.tickets.idea' };
/** From the clinic's side: "waiting" waits for them. */
export const STATUS: Record<SupportTicketStatus, { label: string; badge: string }> = {
  open: { label: 'staff.tickets.open', badge: 'rc-badge-info' }, working: { label: 'staff.tickets.working', badge: 'rc-badge-info' }, waiting: { label: 'staff.tickets.waiting', badge: 'rc-badge-warning' }, solved: { label: 'staff.tickets.solved', badge: 'rc-badge-success' },
};
