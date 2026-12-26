import { inject, Pipe, type PipeTransform } from '@angular/core';
import type { ConsentKind, DocumentCategory, HealthKind, IdentifierKind, PatientStatus, Severity, Sex } from '@rivecore/contracts';
import { ageOn, localDay } from '@rivecore/domain';
import { I18n } from '@rivecore/web-core';

export const SEX_LABEL: Record<Sex, string> = { female: 'staff.sex.female', male: 'staff.sex.male', other: 'staff.sex.other', unknown: 'staff.sex.unknown' };
export const PATIENT_STATUS_LABEL: Record<PatientStatus, string> = { active: 'staff.patientStatus.active', inactive: 'staff.patientStatus.inactive', deceased: 'staff.patientStatus.deceased' };
export const IDENTIFIER_LABEL: Record<IdentifierKind, string> = { national_id: 'staff.identifier.nationalId', passport: 'staff.identifier.passport', insurance: 'staff.identifier.insurance', other: 'staff.identifier.other' };
export const SEVERITY_LABEL: Record<Severity, string> = { severe: 'staff.severity.severe', moderate: 'staff.severity.moderate', mild: 'staff.severity.mild', unknown: 'staff.severity.unknown' };
export const HEALTH_LABEL: Record<HealthKind, string> = {
  allergy: 'staff.health.allergy', alert: 'staff.health.alert', condition: 'staff.health.condition', medication: 'staff.health.medication', surgery: 'staff.health.surgery', family: 'staff.health.family', social: 'staff.health.social',
};
export const DOCUMENT_LABEL: Record<DocumentCategory, string> = {
  clinical: 'staff.document.clinical', lab_result: 'staff.document.labResult', imaging: 'staff.document.imaging', referral: 'staff.document.referral',
  consent: 'staff.document.consent', identification: 'staff.document.identification', insurance: 'staff.document.insurance', other: 'staff.document.other',
};
export const CONSENT_LABEL: Record<ConsentKind, string> = { treatment: 'staff.consent.treatment', data_processing: 'staff.consent.dataProcessing', marketing: 'staff.consent.marketing', photography: 'staff.consent.photography' };

export const today = () => localDay(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);

/** "34 years", "7 months", "about 60 years". */
@Pipe({ name: 'age' })
export class AgePipe implements PipeTransform {
  private readonly i18n = inject(I18n);
  transform(birthDate: string, estimated = false): string {
    const now = today();
    const { value, unit } = ageOn(birthDate > now ? now : birthDate, now);
    const text = this.i18n.t(unit === 'years' ? 'staff.age.years' : value === 1 ? 'staff.age.month' : 'staff.age.months', { n: value });
    return estimated ? this.i18n.t('staff.age.about', { age: text }) : text;
  }
}
