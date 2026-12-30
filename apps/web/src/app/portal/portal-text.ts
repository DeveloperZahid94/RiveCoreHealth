import { inject, Pipe, type PipeTransform } from '@angular/core';
import type { AppointmentStatus, DocumentCategory, Frequency, InvoiceStatus, PortalAppointment, PortalRelation, PrescriptionStatus, PublicBranch, Route } from '@rivecore/contracts';
import { formatMoney } from '@rivecore/domain';
import type { IconName } from '@rivecore/ui';
import { PortalStore } from './portal.store';

interface Label { label: string; icon: IconName; badge: string }
/** Never by colour alone (U-5). Patients do not need the clinic's steps, only what a visit is to them. */
const VISIT: Partial<Record<AppointmentStatus, Label>> = {
  booked: { label: 'portal.visit.booked', icon: 'check', badge: 'rc-badge-success' },
  confirmed: { label: 'portal.visit.booked', icon: 'check', badge: 'rc-badge-success' },
  cancelled: { label: 'portal.visit.cancelled', icon: 'close', badge: '' },
  no_show: { label: 'portal.visit.missed', icon: 'alert', badge: '' },
  completed: { label: 'portal.visit.done', icon: 'check', badge: '' },
};
const ASKED: Label = { label: 'portal.visit.asked', icon: 'clock', badge: 'rc-badge-warning' };
const HERE: Label = { label: 'portal.visit.here', icon: 'user', badge: 'rc-badge-info' };
export const visitLabel = (a: PortalAppointment): Label => (a.needsApproval ? ASKED : VISIT[a.status] ?? HERE);

export const RELATION: Record<PortalRelation, string> = {
  self: 'portal.relation.self', child: 'portal.relation.child', parent: 'portal.relation.parent', partner: 'portal.relation.partner', other: 'portal.relation.other',
};
export const RX_STATUS: Record<PrescriptionStatus, string> = {
  draft: 'portal.rx.open', issued: 'portal.rx.open', partly_dispensed: 'portal.rx.partly', dispensed: 'portal.rx.dispensed', cancelled: 'portal.rx.expired', expired: 'portal.rx.expired',
};
export const ROUTE_LABEL: Record<Route, string> = {
  oral: 'portal.route.oral', sublingual: 'portal.route.sublingual', mouthwash: 'portal.route.mouthwash', topical: 'portal.route.topical', inhaled: 'portal.route.inhaled', nasal: 'portal.route.nasal',
  eye: 'portal.route.eye', ear: 'portal.route.ear', rectal: 'portal.route.rectal', vaginal: 'portal.route.vaginal', injection: 'portal.route.injection',
};
/** The same words as on the clinic's own prescription. Written out: abbreviations like "BD" are misread. */
export const FREQUENCY_LABEL: Record<Frequency, string> = {
  once_daily: 'portal.frequency.onceDaily', twice_daily: 'portal.frequency.twiceDaily', three_daily: 'portal.frequency.threeDaily', four_daily: 'portal.frequency.fourDaily', every_4_hours: 'portal.frequency.every4Hours',
  every_6_hours: 'portal.frequency.every6Hours', every_8_hours: 'portal.frequency.every8Hours', at_night: 'portal.frequency.atNight', alternate_days: 'portal.frequency.alternateDays', weekly: 'portal.frequency.weekly',
  as_needed: 'portal.frequency.asNeeded', single_dose: 'portal.frequency.singleDose',
};
export const BILL_STATUS: Record<InvoiceStatus, { label: string; badge: string }> = {
  draft: { label: 'portal.bill.open', badge: '' }, void: { label: 'portal.bill.credited', badge: '' }, issued: { label: 'portal.bill.open', badge: 'rc-badge-warning' },
  partly_paid: { label: 'portal.bill.partly', badge: 'rc-badge-warning' }, paid: { label: 'portal.bill.paid', badge: 'rc-badge-success' }, credited: { label: 'portal.bill.credited', badge: '' },
};

export const DOCUMENT_LABEL: Record<DocumentCategory, string> = {
  clinical: 'portal.document.clinical', lab_result: 'portal.document.labResult', imaging: 'portal.document.imaging', referral: 'portal.document.referral', consent: 'portal.document.consent',
  identification: 'portal.document.identification', insurance: 'portal.document.insurance', other: 'portal.document.other',
};
/** A name that every phone and computer accepts, with the ending that opens it. */
export const fileName = (title: string, mime: string) => `${title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').trim() || 'file'}.${mime.split('/')[1]?.replace('jpeg', 'jpg') ?? 'bin'}`;
export const sizeText = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`);
/** Gives the browser a file to keep. */
export function saveFile(file: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
/** How far away a day is, on the clock of the branch: 0 is today. */
export const daysUntil = (day: string, timeZone: string, now = new Date()) => Math.round((Date.parse(day) - Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now))) / 86_400_000);

/** A day is a day, whatever the time zone of this phone. */
const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
const DAY = { long: format({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), short: format({ day: 'numeric', month: 'short', year: 'numeric' }), week: format({ weekday: 'short' }), date: format({ day: 'numeric', month: 'short' }), month: format({ month: 'long', year: 'numeric' }) };
export const dayText = (day: string, length: keyof typeof DAY = 'long') => DAY[length].format(new Date(`${day}T00:00:00Z`));
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

@Pipe({ name: 'day' })
export class DayPipe implements PipeTransform {
  transform = dayText;
}
/** An amount in the clinic's currency. */
@Pipe({ name: 'money' })
export class MoneyPipe implements PipeTransform {
  private readonly store = inject(PortalStore);
  transform = (amount: string) => formatMoney(amount, this.store.clinic()?.currency ?? 'USD');
}
/** The name of the clinic's time zone, only where this device is in another one (docs 5.9). */
export function otherZone(timezone: string): string {
  if (Intl.DateTimeFormat().resolvedOptions().timeZone === timezone) return '';
  // Zones with another name can have the same clock.
  const clock = (timeZone?: string) => new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date());
  return clock(timezone) === clock() ? '' : timezone.replaceAll('_', ' ').split('/').reverse().join(', ');
}
/** Only the address of the clinic leaves the page. */
export const mapLink = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address.replace(/\s+/g, ' '))}`;

const WEEK = ['app.day.monday', 'app.day.tuesday', 'app.day.wednesday', 'app.day.thursday', 'app.day.friday', 'app.day.saturday', 'app.day.sunday'];
/** The opening hours of each day. */
export const weekOf = (b: PublicBranch) => WEEK.map((label, i) => ({ label, hours: b.hours.filter((h) => h.weekday === i + 1).map((h) => `${h.from} – ${h.to}`) }));
/** The same, with neighbouring days that have the same hours in one line. */
export const hoursOf = (b: PublicBranch) => weekOf(b).reduce<{ from: string; to: string | null; hours: string[] }[]>((lines, d) => {
  const last = lines.at(-1);
  if (last && last.hours.join() === d.hours.join()) last.to = d.label;
  else lines.push({ from: d.label, to: null, hours: d.hours });
  return lines;
}, []);
/** For a face without a photo: "Dr Dana Dentist" is DD. */
export const initials = (name: string) => { const words = name.replace(/^((dr|prof|mr|mrs|ms|miss)\.?\s+)+/i, '').split(/\s+/).filter(Boolean); return [words[0], words.length > 1 ? words.at(-1) : ''].map((w) => [...(w ?? '')][0] ?? '').join('').toUpperCase(); };
/** Open now, by the clock of the branch: until when, or when it opens again (`day` is null for today). */
export function openNow(b: PublicBranch, now = new Date()): { open: boolean; time: string | null; day: string | null } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: b.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((p) => [p.type, p.value]));
  const today = `${parts['year']}-${parts['month']}-${parts['day']}`, time = `${parts['hour']}:${parts['minute']}`;
  for (let i = 0; i < 8; i++) {
    const day = addDays(today, i), weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
    if (b.holidays.some((h) => h.day === day)) continue;
    const hours = b.hours.filter((h) => h.weekday === weekday + 1 && (i || h.to > time)).sort((x, y) => x.from.localeCompare(y.from))[0];
    if (hours) return !i && hours.from <= time ? { open: true, time: hours.to, day: null } : { open: false, time: hours.from, day: i ? WEEK[weekday] : null };
  }
  return { open: false, time: null, day: null };
}
