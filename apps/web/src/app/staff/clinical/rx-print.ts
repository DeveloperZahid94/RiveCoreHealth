import { inject, Injectable } from '@angular/core';
import type { PrescriptionDocument } from '@rivecore/contracts';
import { formatMoney } from '@rivecore/domain';
import { I18n } from '@rivecore/web-core';
import { makeRx, paperWords, type RxPaper } from '@rivecore/web-paper';
import { dayText } from '../appointment-text';
import { ClinicStore } from '../clinic.store';
import { PatientApi } from '../patient-api';
import { AgePipe, SEX_LABEL } from '../patients/patient-text';
import { DirectionsPipe, RX_STATUS } from './clinical-text';

/** A prescription of this clinic, ready to be drawn. Provide it where it is used, with AgePipe and DirectionsPipe. */
@Injectable()
export class RxPrint {
  private readonly i18n = inject(I18n);
  private readonly store = inject(ClinicStore);
  private readonly files = inject(PatientApi);
  private readonly age = inject(AgePipe);
  private readonly directions = inject(DirectionsPipe);
  constructor() { this.i18n.add(paperWords); }

  async of(r: PrescriptionDocument): Promise<RxPaper> {
    const t = (key: string, values?: Record<string, string | number>) => this.i18n.t(key, values), p = r.patient, h = r.head, clinic = this.store.clinic();
    // Without the pictures it is still the prescription.
    const file = (there: boolean, path: string) => (there ? this.files.file(path).catch(() => null) : null);
    const [logo, signature] = await Promise.all([file(h.hasLogo, 'logo'), file(h.hasSignature, `practitioners/${h.practitionerId}/signature`)]);
    return makeRx({
      paper: r.paper, dental: r.dental, logo, signature, note: r.note, title: t('staff.rx.numbered', { n: r.number ?? '' }), money: (amount) => formatMoney(amount, clinic?.currency ?? 'USD', clinic?.locale),
      warning: r.status === 'cancelled' || r.status === 'expired' ? [t(RX_STATUS[r.status].label), r.cancelReason].filter(Boolean).join(': ') : null,
      facts: [
        [t('staff.paper.patient'), `${p.fullName}, ${p.mrn}`], [t('staff.paper.person'), `${t(SEX_LABEL[p.sex])}, ${this.age.transform(p.birthDate, p.birthEstimated)}${p.birthEstimated ? '' : ` (${dayText(p.birthDate)})`}`],
        [t('staff.paper.issuedOn'), r.day ? dayText(r.day) : ''], [t('staff.paper.until'), r.validUntil ? dayText(r.validUntil) : ''],
        [t('staff.paper.allergies'), p.allergies.join(', ') || t(p.noKnownAllergies ? 'staff.paper.noAllergies' : 'staff.paper.notAsked')],
      ],
      medicines: r.items.map((i) => ({ name: i.name, how: this.directions.transform(i), notes: [t('staff.rx.quantityOf', { n: i.quantity }), i.instructions, i.overrideReason && t('staff.rx.allergyKnown', { names: i.allergies.join(', '), reason: i.overrideReason })].filter((n): n is string => !!n) })),
      head: { ...h, registrationNo: h.registrationNo && t('staff.paper.registration', { n: h.registrationNo }) },
    }, this.i18n);
  }
}
