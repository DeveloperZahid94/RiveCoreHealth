import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { PortalPrescription, PortalPrescriptionDetail } from '@rivecore/contracts';
import { formatMoney } from '@rivecore/domain';
import { I18n } from '@rivecore/web-core';
import type { RxPaper } from '@rivecore/web-paper';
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

  /** In the clinic's design. The part that draws is loaded when somebody wants it. */
  async paper(r: PortalPrescriptionDetail): Promise<RxPaper> {
    const t = (key: string, values?: Record<string, string | number>) => this.i18n.t(key, values), currency = this.store.clinic()?.currency ?? 'USD';
    const [{ makeRx, paperWords }, logo] = await Promise.all([
      import('./rx-file'),
      r.head.hasLogo ? firstValueFrom(this.http.get(this.store.url('/logo'), { responseType: 'blob' })).catch(() => null) : null,
    ]);
    this.i18n.add(paperWords);
    return makeRx({
      paper: r.paper, dental: r.dental, title: t('portal.rx.title', { n: r.number }), logo, signature: null, head: r.head, note: r.note, money: (amount) => formatMoney(amount, currency),
      warning: r.status === 'expired' || r.status === 'cancelled' ? t(RX_STATUS[r.status]) : null,
      facts: [[t('portal.confirm.for'), `${r.patient.fullName}, ${r.patient.mrn}`], [t('portal.person.birth'), dayText(r.patient.birthDate, 'short')], [t('portal.rx.day'), dayText(r.day, 'short')], [t('portal.rx.until'), dayText(r.validUntil, 'short')],
        ...(r.status === 'dispensed' || r.status === 'partly_dispensed' ? [[t('portal.rx.status'), t(RX_STATUS[r.status])] as [string, string]] : [])],
      medicines: r.items.map((i) => ({ name: i.name, how: this.how(i), notes: [i.quantity && t('portal.rx.quantity', { n: i.quantity }), i.instructions].filter((n): n is string => !!n) })),
    }, this.i18n);
  }
  async save(r: PortalPrescriptionDetail): Promise<void> {
    const [{ drawRx, pdfOf }, paper] = await Promise.all([import('./rx-file'), this.paper(r)]);
    saveFile(await pdfOf(await drawRx(paper), paper.title), fileName(paper.title, 'application/pdf'));
  }
}
