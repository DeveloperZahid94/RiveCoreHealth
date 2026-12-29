import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import type { VisitToBill } from '@rivecore/contracts';
import { Alert, Pager } from '@rivecore/ui';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BillingApi } from '../billing-api';
import { ClinicStore } from '../clinic.store';

/** Signed visits without an invoice. One click makes the draft and opens it (BL-1). */
@Component({
  selector: 'rc-visits-to-bill',
  imports: [Alert, DayPipe, Pager, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
    <ul>
      @for (v of pages.rows(); track v.encounterId) {
        <li><span>@if (withPatient()) {<strong>{{ v.patient.fullName }}</strong>&ngsp;<span class="rc-muted">{{ v.patient.mrn }}</span><br />}{{ v.day | day }}, {{ v.time }}&ngsp;<span class="rc-muted">{{ v.practitioner }}, {{ v.branch }}</span></span>
          @if (clinic.can('billing.create')) {<button type="button" class="rc-btn" [disabled]="busy() === v.encounterId" [attr.aria-label]="'staff.bill.makeFor' | t: { name: v.patient.fullName + ', ' + (v.day | day) }" (click)="make(v)">{{ 'staff.bill.make' | t }}</button>}</li>
      }
    </ul><rc-pager [of]="pages" />
  `,
  styles: `
    ul { margin: 0; padding: 0; list-style: none; }
    li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--rc-space-2) var(--rc-space-4); padding-block: var(--rc-space-2); } li + li { border-block-start: 1px solid var(--rc-border); }
    li > span { flex: 1 1 14rem; min-inline-size: 0; overflow-wrap: anywhere; }
  `,
})
export class VisitsToBill {
  readonly visits = input.required<VisitToBill[]>();
  readonly withPatient = input(true);
  protected readonly pages = listPages(() => this.visits());
  private readonly api = inject(BillingApi);
  protected readonly clinic = inject(ClinicStore);
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly busy = signal('');
  protected async make(v: VisitToBill): Promise<void> {
    this.busy.set(v.encounterId);
    await this.state.submit(() => this.api.openVisit(v.encounterId));
    this.busy.set('');
  }
}
