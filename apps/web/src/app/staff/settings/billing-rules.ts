import { ChangeDetectionStrategy, Component, effect, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Settings } from '@rivecore/contracts';
import { Alert, Field, InputDirective } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { injectNotices, orNull, refill } from './shared';

/** How discounts and taxes work on new invoices. */
@Component({
  selector: 'rc-billing-rules',
  imports: [Alert, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="rc-card rc-stack" aria-labelledby="m-rules" [formGroup]="form" (ngSubmit)="save()" novalidate>
      <h2 id="m-rules">{{ 'staff.billing.rules' | t }}</h2>
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      <rc-field [label]="'staff.billing.limit' | t" [hint]="'staff.billing.limitHint' | t" [error]="state.error('discountLimit')" [required]="true"><input rcInput type="number" min="0" max="100" step="0.5" formControlName="discountLimit" /></rc-field>
      <div><label class="rc-check"><input type="checkbox" formControlName="taxesIncluded" />{{ 'staff.billing.included' | t }}</label><p class="rc-muted">{{ 'staff.billing.includedHint' | t }}</p></div>
      <rc-field [label]="'staff.billing.note' | t" [hint]="'staff.billing.noteHint' | t" [error]="state.error('invoiceNote')"><input rcInput maxlength="300" formControlName="invoiceNote" autocomplete="off" /></rc-field>
      <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button></div>
    </form>
  `,
})
export class BillingRules {
  readonly settings = input.required<Settings>();
  readonly saved = output();
  private readonly api = inject(ClinicApi);
  private readonly notices = injectNotices();
  protected readonly form = inject(NonNullableFormBuilder).group({ discountLimit: [10, [Validators.required, Validators.min(0), Validators.max(100)]], taxesIncluded: [false], invoiceNote: [''] });
  protected readonly state = new FormState(this.form);

  constructor() {
    protectUnsaved(() => this.form.dirty);
    effect(() => {
      const b = this.settings().billing;
      refill(this.form, { ...b, invoiceNote: b.invoiceNote ?? '' });
    });
  }
  protected async save(): Promise<void> {
    const { invoiceNote, ...v } = this.form.getRawValue();
    if (!(await this.state.submit(() => this.api.saveSettings('billing', this.settings().version, { ...v, invoiceNote: orNull(invoiceNote) })))) return;
    this.notices.saved();
    this.saved.emit();
  }
}
