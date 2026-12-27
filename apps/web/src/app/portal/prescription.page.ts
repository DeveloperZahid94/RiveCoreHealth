import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import type { PortalPrescription } from '@rivecore/contracts';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { PortalPaper } from './paper';
import { PortalApi } from './portal-api';
import { DayPipe, FREQUENCY_LABEL, ROUTE_LABEL, RX_STATUS } from './portal-text';
import { Unlock } from './unlock';

@Component({
  selector: 'rc-portal-prescription-page',
  imports: [DayPipe, PortalPaper, TranslatePipe, Unlock],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-unlock [of]="data" />
    @if (data.hasValue()) {
      @let r = data.value();
      <rc-portal-paper [heading]="'portal.rx.title' | t: { n: r.number }" [head]="r.head">
        <p><strong>{{ r.patient.fullName }}</strong>, {{ r.patient.mrn }}<br />{{ 'portal.rx.day' | t }}: {{ r.day | day: 'short' }}<br />{{ 'portal.rx.until' | t }}: {{ r.validUntil | day: 'short' }}<br />{{ status[r.status] | t }}</p>
        <ol>@for (i of r.items; track $index) {<li><strong>{{ i.name }}</strong><br />{{ how(i) }}@if (i.durationDays) {, {{ 'portal.rx.days' | t: { n: i.durationDays } }}}@if (i.quantity) {<br />{{ 'portal.rx.quantity' | t: { n: i.quantity } }}}@if (i.instructions) {<br />{{ i.instructions }}}</li>}</ol>
        @if (r.note) {<p>{{ r.note }}</p>}
        <p><strong>{{ r.head.practitioner }}</strong>@if (r.head.registrationNo) {<br />{{ r.head.registrationNo }}}</p>
        @if (r.head.note) {<p class="rc-muted">{{ r.head.note }}</p>}
      </rc-portal-paper>
    }
  `,
  styles: `ol { display: grid; gap: var(--rc-space-3); margin: 0; padding-inline-start: var(--rc-space-6); }`,
})
export default class PrescriptionPage {
  readonly id = input.required<string>();
  private readonly api = inject(PortalApi);
  protected readonly status = RX_STATUS;
  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.prescription(params) });
  private readonly i18n = inject(I18n);
  protected how = (i: PortalPrescription['items'][number]) => [i.dose, i.route && this.i18n.t(ROUTE_LABEL[i.route]), i.frequency && this.i18n.t(FREQUENCY_LABEL[i.frequency])].filter(Boolean).join(', ');
}
