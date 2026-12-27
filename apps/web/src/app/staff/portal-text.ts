import type { PortalRelation } from '@rivecore/contracts';

/** What the patient is to the person who holds the account. */
export const RELATION_LABEL: Record<PortalRelation, string> = {
  self: 'staff.relation.self', child: 'staff.relation.child', parent: 'staff.relation.parent', partner: 'staff.relation.partner', other: 'staff.relation.other',
};
