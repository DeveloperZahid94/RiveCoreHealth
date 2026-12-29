import { ChangeDetectionStrategy, Component, inject, input, resource, signal } from '@angular/core';
import type { PortalPrescriptionDetail } from '@rivecore/contracts';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { PortalPaper } from './paper';
import { PortalApi } from './portal-api';
import { DayPipe, RX_STATUS } from './portal-text';
import { RxDownload } from './rx-download';
import { Unlock } from './unlock';

@Component({
  selector: 'rc-portal-prescription-page',
  imports: [DayPipe, Icon, PortalPaper, TranslatePipe, Unlock],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-unlock [of]="data" />
    @if (data.hasValue()) {
      @let r = data.value();
      <rc-portal-paper [heading]="'portal.rx.title' | t: { n: r.number }" [head]="r.head">
        <button paperActions type="button" class="rc-btn rc-btn-primary" [disabled]="busy()" [attr.aria-busy]="busy()" (click)="save(r)"><rc-icon name="download" />{{ 'portal.files.download' | t }}</button>
        <p><strong>{{ r.patient.fullName }}</strong>, {{ r.patient.mrn }}<br />{{ 'portal.rx.day' | t }}: {{ r.day | day: 'short' }}<br />{{ 'portal.rx.until' | t }}: {{ r.validUntil | day: 'short' }}<br />{{ status[r.status] | t }}</p>
        <ol>@for (i of r.items; track $index) {<li><strong>{{ i.name }}</strong><br />{{ paper.how(i) }}@if (i.quantity) {<br />{{ 'portal.rx.quantity' | t: { n: i.quantity } }}}@if (i.instructions) {<br />{{ i.instructions }}}</li>}</ol>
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
  protected readonly paper = inject(RxDownload);
  protected readonly busy = signal(false);
  protected async save(r: PortalPrescriptionDetail): Promise<void> {
    this.busy.set(true);
    await this.paper.save(r).finally(() => this.busy.set(false));
  }
}
