import type { Person } from '@rivecore/contracts';

export const PERSON_LABEL: Record<Person['status'], string> = { invited: 'staff.person.statusInvited', active: 'staff.person.statusActive', disabled: 'staff.person.statusDisabled' };
