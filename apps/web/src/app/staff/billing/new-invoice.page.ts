import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { Alert } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { PatientFinder } from '../patients/patient-finder';

/** An invoice without a visit: first for whom. */
@Component({
  selector: 'rc-new-invoice-page',
  imports: [Alert, BranchPicker, PatientFinder, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.bill.new' | t }}</h1><rc-branch-picker /></div>
    @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
    <p>{{ 'staff.bill.forWhom' | t }}</p>
    <rc-patient-finder [pick]="true" (picked)="start($event.id)" />
  `,
  styles: `:host { max-inline-size: 48rem; } .rc-page-head { margin: 0; }`,
})
export default class NewInvoicePage {
  private readonly api = inject(BillingApi);
  private readonly branch = inject(BranchStore);
  private readonly key = crypto.randomUUID();
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected async start(patient: string): Promise<void> {
    const branch = this.branch.id();
    if (branch) await this.state.submit(() => this.api.openNew(this.key, patient, branch));
  }
}
