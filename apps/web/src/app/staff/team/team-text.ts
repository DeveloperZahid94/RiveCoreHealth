import type { DayStatus, Leave, PayKind, PayLine } from '@rivecore/contracts';
import type { IconName } from '@rivecore/ui';

/** Never by colour alone (U-5): each kind of day has a word, a letter for tables and an icon. */
export const DAY: Record<DayStatus, { label: string; short: string; icon: IconName | null; tone: string }> = {
  none: { label: 'staff.team.day.none', short: '', icon: null, tone: 'none' },
  off: { label: 'staff.team.day.off', short: '–', icon: null, tone: 'off' },
  holiday: { label: 'staff.team.day.holiday', short: 'H', icon: 'calendar', tone: 'info' },
  leave: { label: 'staff.team.day.leave', short: 'L', icon: 'signOut', tone: 'info' },
  present: { label: 'staff.team.day.present', short: '✓', icon: 'check', tone: 'success' },
  half: { label: 'staff.team.day.half', short: '½', icon: 'clock', tone: 'warning' },
  absent: { label: 'staff.team.day.absent', short: 'A', icon: 'close', tone: 'danger' },
  extra: { label: 'staff.team.day.extra', short: '+', icon: 'plus', tone: 'success' },
  waiting: { label: 'staff.team.day.waiting', short: '…', icon: 'clock', tone: 'warning' },
  rejected: { label: 'staff.team.day.rejected', short: '✕', icon: 'close', tone: 'danger' },
  upcoming: { label: 'staff.team.day.upcoming', short: '', icon: null, tone: '' },
};
export const LEAVE: Record<Leave['status'], { label: string; icon: IconName; badge: string }> = {
  asked: { label: 'staff.team.leave.asked', icon: 'clock', badge: 'rc-badge-warning' }, approved: { label: 'staff.team.leave.approved', icon: 'check', badge: 'rc-badge-success' },
  refused: { label: 'staff.team.leave.refused', icon: 'close', badge: 'rc-badge-danger' }, cancelled: { label: 'staff.team.leave.cancelled', icon: 'back', badge: '' },
};
export const PAY_KIND: Record<PayKind, string> = { monthly: 'staff.pay.kind.monthly', daily: 'staff.pay.kind.daily', hourly: 'staff.pay.kind.hourly' };
export const PAY_LINE: Record<PayLine, string> = {
  salary: 'staff.pay.line.salary', not_employed: 'staff.pay.line.notEmployed', absent: 'staff.pay.line.absent', unpaid_leave: 'staff.pay.line.unpaidLeave', extra_days: 'staff.pay.line.extraDays', days: 'staff.pay.line.days', paid_leave: 'staff.pay.line.paidLeave',
  hours: 'staff.pay.line.hours', overtime: 'staff.pay.line.overtime', addition: 'staff.pay.line.addition', deduction: 'staff.pay.line.deduction', bonus: 'staff.pay.line.bonus', taken_off: 'staff.pay.line.takenOff', advance: 'staff.pay.line.advance',
};
/** 1 is Monday, as in the database. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7].map((n) => { const d = new Date(Date.UTC(2024, 0, n)); return { n, long: new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(d), short: new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(d) }; });
export const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** "2027-03", also from a day. */
export const monthName = (month: string) => MONTH.format(new Date(`${month.slice(0, 7)}-01T00:00:00Z`));
export const addMonths = (month: string, n: number) => { const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** 455 minutes as "7:35". */
export const hours = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
