import { inject, Pipe, type PipeTransform } from '@angular/core';
import type { Answer, Frequency, LetterKind, PrescriptionStatus, Route, RxLine, RxLineInput, TemplateField, Vitals } from '@rivecore/contracts';
import { bmi } from '@rivecore/domain';
import { I18n } from '@rivecore/web-core';
import { dayText } from '../appointment-text';

export const ROUTE_LABEL: Record<Route, string> = {
  oral: 'staff.route.oral', sublingual: 'staff.route.sublingual', mouthwash: 'staff.route.mouthwash', topical: 'staff.route.topical', inhaled: 'staff.route.inhaled', nasal: 'staff.route.nasal',
  eye: 'staff.route.eye', ear: 'staff.route.ear', rectal: 'staff.route.rectal', vaginal: 'staff.route.vaginal', injection: 'staff.route.injection',
};
/** Written out: abbreviations like "BD" are misread. */
export const FREQUENCY_LABEL: Record<Frequency, string> = {
  once_daily: 'staff.frequency.onceDaily', twice_daily: 'staff.frequency.twiceDaily', three_daily: 'staff.frequency.threeDaily', four_daily: 'staff.frequency.fourDaily', every_4_hours: 'staff.frequency.every4Hours',
  every_6_hours: 'staff.frequency.every6Hours', every_8_hours: 'staff.frequency.every8Hours', at_night: 'staff.frequency.atNight', alternate_days: 'staff.frequency.alternateDays', weekly: 'staff.frequency.weekly',
  as_needed: 'staff.frequency.asNeeded', single_dose: 'staff.frequency.singleDose',
};
export const RX_STATUS: Record<PrescriptionStatus, { label: string; badge: string }> = {
  draft: { label: 'staff.rxStatus.draft', badge: 'rc-badge-warning' }, issued: { label: 'staff.rxStatus.issued', badge: 'rc-badge-info' }, partly_dispensed: { label: 'staff.rxStatus.partlyDispensed', badge: 'rc-badge-warning' },
  dispensed: { label: 'staff.rxStatus.dispensed', badge: 'rc-badge-success' }, cancelled: { label: 'staff.rxStatus.cancelled', badge: 'rc-badge-danger' }, expired: { label: 'staff.rxStatus.expired', badge: '' },
};
export const LETTER_LABEL: Record<LetterKind, string> = { certificate: 'staff.letter.certificate', referral: 'staff.letter.referral' };

type Measure = Exclude<keyof Vitals, 'id' | 'encounterId' | 'measuredAt' | 'measured' | 'by' | 'mine'>;
/** In the order they are measured. */
export const MEASURES: readonly { key: Measure; label: string; unit: string; step: number; min: number; max: number }[] = [
  { key: 'systolic', label: 'staff.vitals.systolic', unit: 'mmHg', step: 1, min: 40, max: 300 }, { key: 'diastolic', label: 'staff.vitals.diastolic', unit: 'mmHg', step: 1, min: 20, max: 200 },
  { key: 'pulse', label: 'staff.vitals.pulse', unit: '/min', step: 1, min: 20, max: 300 }, { key: 'temperatureC', label: 'staff.vitals.temperature', unit: '°C', step: 0.1, min: 30, max: 45 },
  { key: 'breaths', label: 'staff.vitals.breaths', unit: '/min', step: 1, min: 4, max: 120 }, { key: 'spo2', label: 'staff.vitals.spo2', unit: '%', step: 1, min: 40, max: 100 },
  { key: 'weightKg', label: 'staff.vitals.weight', unit: 'kg', step: 0.01, min: 0.3, max: 500 }, { key: 'heightCm', label: 'staff.vitals.height', unit: 'cm', step: 0.1, min: 20, max: 260 },
  { key: 'headCm', label: 'staff.vitals.head', unit: 'cm', step: 0.1, min: 20, max: 70 }, { key: 'glucose', label: 'staff.vitals.glucose', unit: 'mmol/l', step: 0.1, min: 0.5, max: 60 },
  { key: 'pain', label: 'staff.vitals.pain', unit: '/10', step: 1, min: 0, max: 10 },
];
/** What was measured, ready to read: blood pressure as one value, the body mass index worked out. */
export function vitalsRead(v: Vitals): { label: string; value: string }[] {
  const index = bmi(v.weightKg, v.heightCm);
  return [
    ...(v.systolic !== null ? [{ label: 'staff.vitals.pressure', value: `${v.systolic}/${v.diastolic} mmHg` }] : []),
    ...MEASURES.slice(2).flatMap((m) => (v[m.key] === null ? [] : [{ label: m.label, value: `${v[m.key]}${/^[/%]/.test(m.unit) ? '' : ' '}${m.unit}` }])),
    ...(index ? [{ label: 'staff.vitals.bmi', value: String(index) }] : []),
  ];
}

/** "1 tablet, by mouth, 3 times a day, for 7 days" */
@Pipe({ name: 'directions', pure: false })
export class DirectionsPipe implements PipeTransform {
  private readonly i18n = inject(I18n);
  transform = (l: Pick<RxLineInput, 'dose' | 'route' | 'frequency' | 'durationDays'>) =>
    [l.dose, this.i18n.t(ROUTE_LABEL[l.route]), this.i18n.t(FREQUENCY_LABEL[l.frequency]), ...(l.durationDays ? [this.i18n.t(l.durationDays === 1 ? 'staff.rx.forDay' : 'staff.rx.forDays', { n: l.durationDays })] : [])].join(', ');
}

export const isEmpty = (a: Answer | undefined) => a === undefined || a === null || a === false || (Array.isArray(a) && !a.length) || (typeof a === 'string' && !a.trim());
@Pipe({ name: 'answer', pure: false })
export class AnswerPipe implements PipeTransform {
  private readonly i18n = inject(I18n);
  transform(a: Answer | undefined, field: TemplateField): string {
    if (a === true) return this.i18n.t('staff.yes');
    if (isEmpty(a)) return '';
    if (field.type === 'date') return dayText(String(a));
    return `${Array.isArray(a) ? a.join(', ') : a}${field.unit ? ` ${field.unit}` : ''}`;
  }
}
/** The same line for another prescription: nothing that belongs to one patient goes with it. */
export const copyLine = ({ itemId, medicineCode, name, dose, route, frequency, durationDays, quantity, instructions }: RxLine): RxLineInput => ({ itemId, medicineCode, name, dose, route, frequency, durationDays, quantity, instructions, overrideReason: null });
export const lineInput = (l: RxLine): RxLineInput => ({ ...copyLine(l), overrideReason: l.overrideReason });
