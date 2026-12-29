import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { PortalPrescription, PortalPrescriptionDetail } from '@rivecore/contracts';
import { I18n } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';
import { dayText, fileName, FREQUENCY_LABEL, ROUTE_LABEL, RX_STATUS, saveFile } from './portal-text';
import { PortalStore } from './portal.store';

/** A prescription as a file for the pharmacy or the family (PP-12). */
@Injectable({ providedIn: 'root' })
export class RxDownload {
  private readonly i18n = inject(I18n);
  private readonly http = inject(HttpClient);
  private readonly store = inject(PortalStore);

  /** "1 tablet, by mouth, 2 times a day" */
  how = (i: PortalPrescription['items'][number]) =>
    [i.dose, i.route && this.i18n.t(ROUTE_LABEL[i.route]), i.frequency && this.i18n.t(FREQUENCY_LABEL[i.frequency]), i.durationDays && this.i18n.t('portal.rx.days', { n: i.durationDays })].filter(Boolean).join(', ');

  async save(r: PortalPrescriptionDetail): Promise<void> {
    const t = (key: string, values?: Record<string, string | number>) => this.i18n.t(key, values), title = t('portal.rx.title', { n: r.number });
    const [{ prescriptionPdf }, logo] = await Promise.all([
      import('./prescription-pdf'),
      r.head.hasLogo ? firstValueFrom(this.http.get(this.store.url('/logo'), { responseType: 'blob' })).catch(() => null) : null,
    ]);
    saveFile(await prescriptionPdf({
      title, logo, head: r.head, note: r.note,
      facts: [[t('portal.confirm.for'), `${r.patient.fullName}, ${r.patient.mrn}`], [t('portal.person.birth'), dayText(r.patient.birthDate, 'short')], [t('portal.rx.day'), dayText(r.day, 'short')], [t('portal.rx.until'), dayText(r.validUntil, 'short')],
        ...(r.status === 'dispensed' || r.status === 'expired' || r.status === 'partly_dispensed' ? [[t('portal.rx.status'), t(RX_STATUS[r.status])] as [string, string]] : [])],
      medicines: r.items.map((i) => ({ name: i.name, how: this.how(i), notes: [i.quantity && t('portal.rx.quantity', { n: i.quantity }), i.instructions].filter((n): n is string => !!n) })),
    }), fileName(title, 'application/pdf'));
  }
}
