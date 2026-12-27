import type { TrendsReport } from '@rivecore/contracts';

type Figures = Omit<TrendsReport['months'][number], 'month'>;
/** What the branches and the months are compared by. Money is left out for people who may not see it. */
export const FIGURES: { key: keyof Figures; label: string; money: boolean }[] = [
  { key: 'revenue', label: 'staff.report.revenue', money: true }, { key: 'collected', label: 'staff.report.collected', money: true }, { key: 'expenses', label: 'staff.report.expenses', money: true },
  { key: 'appointments', label: 'staff.report.appointments', money: false }, { key: 'came', label: 'staff.report.came', money: false }, { key: 'noShow', label: 'staff.report.noShow', money: false },
  { key: 'visits', label: 'staff.report.visits', money: false }, { key: 'patients', label: 'staff.report.seen', money: false }, { key: 'registered', label: 'staff.report.registered', money: false },
];
export const shownFigures = (rows: readonly Figures[]) => FIGURES.filter((f) => rows.some((r) => r[f.key] !== null));

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }), WITH_YEAR = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const first = (month: string) => new Date(`${month.slice(0, 7)}-01T00:00:00Z`);
export const monthShort = (month: string) => MONTH.format(first(month));
export const monthLong = (month: string) => WITH_YEAR.format(first(month));
/** The first day of the month that makes it twelve with this one. */
export const yearOfMonths = (last: string) => {
  const d = first(last);
  d.setUTCMonth(d.getUTCMonth() - 11);
  return d.toISOString().slice(0, 10);
};
/** 2024-01-01 was a Monday. */
export const weekdayName = (weekday: number, length: 'short' | 'long') => new Intl.DateTimeFormat('en-GB', { weekday: length, timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, weekday)));
export const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '');
