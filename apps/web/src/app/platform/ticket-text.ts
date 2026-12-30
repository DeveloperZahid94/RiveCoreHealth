import type { SupportTicketStatus, TicketCategory } from '@rivecore/contracts';

export const CATEGORY: Record<TicketCategory, string> = { problem: 'platform.tickets.problem', question: 'platform.tickets.question', billing: 'platform.tickets.billing', idea: 'platform.tickets.idea' };
/** From our side: "open" waits for us. */
export const STATUS: Record<SupportTicketStatus, { label: string; badge: string }> = {
  open: { label: 'platform.tickets.open', badge: 'rc-badge-danger' }, working: { label: 'platform.tickets.working', badge: 'rc-badge-info' }, waiting: { label: 'platform.tickets.waiting', badge: 'rc-badge-warning' }, solved: { label: 'platform.tickets.solved', badge: 'rc-badge-success' },
};
