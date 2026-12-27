import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { ClinicStore } from '../clinic.store';
import { ClinicalApi } from '../clinical-api';
import { RX_STATUS } from '../clinical/clinical-text';
import { Paper } from '../clinical/paper';
import { RxLines } from '../clinical/rx-lines';

/** A prescription as the patient takes it to the pharmacy. */
@Component({
  selector: 'rc-prescription-page',
  imports: [DayPipe, Icon, LoadState, Paper, RouterLink, RxLines, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let r = data.value();
      <rc-paper [heading]="'staff.rx.numbered' | t: { n: r.number ?? '' }" [head]="r.head" [patient]="r.patient">
        @if (store.can('emr.view')) {<a rcPaperActions class="rc-btn" [routerLink]="['/visits', r.encounterId]"><rc-icon name="back" />{{ 'staff.consult.back' | t }}</a>}
        @if (r.status === 'cancelled' || r.status === 'expired') {<p class="void"><strong>{{ status[r.status].label | t }}</strong>@if (r.cancelReason) {: {{ r.cancelReason }}}</p>}
        <p>{{ 'staff.paper.issued' | t: { day: ((r.day ?? '') | day) } }}<br />{{ 'staff.paper.validUntil' | t: { day: ((r.validUntil ?? '') | day) } }}</p>
        <p><strong>{{ 'staff.paper.allergies' | t }}</strong> {{ r.patient.allergies.join(', ') || ((r.patient.noKnownAllergies ? 'staff.paper.noAllergies' : 'staff.paper.notAsked') | t) }}</p>
        <rc-rx-lines [lines]="r.items" />
        @if (r.note) {<p>{{ r.note }}</p>}
        @if (r.head.note) {<p class="rc-muted">{{ r.head.note }}</p>}
      </rc-paper>
    }
  `,
  styles: `.void { padding: var(--rc-space-3); border: 2px solid var(--rc-danger); color: var(--rc-danger); }`,
})
export default class PrescriptionPage {
  readonly id = input.required<string>();
  private readonly api = inject(ClinicalApi);
  protected readonly store = inject(ClinicStore);
  protected readonly status = RX_STATUS;
  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.prescription(params) });
}
