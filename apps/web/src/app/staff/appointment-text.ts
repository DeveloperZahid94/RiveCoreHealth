import { Pipe, type PipeTransform } from '@angular/core';
import type { AppointmentLine, AppointmentStatus } from '@rivecore/contracts';
import type { IconName } from '@rivecore/ui';

/** Never by colour alone (U-5): every status has a word and an icon. */
export const STATUS: Record<AppointmentStatus, { label: string; icon: IconName; badge: string }> = {
  held: { label: 'staff.visit.held', icon: 'clock', badge: '' },
  expired: { label: 'staff.visit.expired', icon: 'close', badge: '' },
  booked: { label: 'staff.visit.booked', icon: 'calendar', badge: 'rc-badge-info' },
  confirmed: { label: 'staff.visit.confirmed', icon: 'check', badge: 'rc-badge-info' },
  checked_in: { label: 'staff.visit.checkedIn', icon: 'user', badge: 'rc-badge-warning' },
  in_consultation: { label: 'staff.visit.inConsultation', icon: 'users', badge: 'rc-badge-success' },
  completed: { label: 'staff.visit.completed', icon: 'check', badge: '' },
  cancelled: { label: 'staff.visit.cancelled', icon: 'close', badge: '' },
  no_show: { label: 'staff.visit.noShow', icon: 'alert', badge: 'rc-badge-danger' },
};
const ASKED = { label: 'staff.visit.asked', icon: 'alert', badge: 'rc-badge-warning' } as const;
/** Asked for online and not answered yet is more than "booked". */
export const statusOf = (a: Pick<AppointmentLine, 'status' | 'needsApproval'>) => (a.needsApproval ? ASKED : STATUS[a.status]);
export const OPEN: readonly AppointmentStatus[] = ['booked', 'confirmed'];

/** "Mon 14 Jan 2027": a day is a day, whatever the time zone of this computer. */
@Pipe({ name: 'day' })
export class DayPipe implements PipeTransform {
  transform = (day: string, length: 'long' | 'short' = 'short') => dayText(day, length);
}
const LONG = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const SHORT = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const dayText = (day: string, length: 'long' | 'short' = 'short') => (length === 'long' ? LONG : SHORT).format(new Date(`${day}T00:00:00Z`));
