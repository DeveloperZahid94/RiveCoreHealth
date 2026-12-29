import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, output, resource, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { ClinicDetail } from '@rivecore/contracts';
import { addDays, localDay } from '@rivecore/domain';
import { Alert, Dialog, Field, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, I18n, listPages, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi } from './platform-api';

/** What the clinic paid for RiveCoreHealth, entered by hand. A payment moves the last paid day. */
@Component({
  selector: 'rc-clinic-payments',
  imports: [Alert, DatePipe, Dialog, Field, InputDirective, LoadState, Pager, ReactiveFormsModule, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="rc-card rc-stack" aria-labelledby="c-payments">
      <div class="rc-page-head"><h2 id="c-payments">{{ 'platform.pay.title' | t }}</h2><button type="button" class="rc-btn" (click)="open()">{{ 'platform.pay.add' | t }}</button></div>
      <p>{{ clinic().paidUntil ? ('platform.pay.until' | t: { date: (clinic().paidUntil | date: 'd MMM y') ?? '' }) : ('platform.pay.noEnd' | t) }}</p>
      <rc-load-state [of]="payments" />
      @if (payments.hasValue() && payments.value().length) {
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.pay.title' | t"><table class="rc-table"><thead><tr><th scope="col">{{ 'platform.pay.paidOn' | t }}</th><th scope="col" class="rc-num">{{ 'platform.pay.amount' | t }}</th><th scope="col">{{ 'platform.pay.paidUntil' | t }}</th><th scope="col">{{ 'platform.pay.reference' | t }}</th><th scope="col">{{ 'platform.audit.who' | t }}</th></tr></thead>
          <tbody>@for (p of pages.rows(); track p.id) {<tr><td>{{ p.paidOn | date: 'd MMM y' }}</td><td class="rc-num">{{ p.amount }} {{ p.currency }}</td><td>{{ p.paidUntil | date: 'd MMM y' }}</td><td>{{ p.reference }}</td><td>{{ p.admin }}</td></tr>}</tbody></table></div><rc-pager [of]="pages" />
      }
    </section>
    <rc-dialog [heading]="'platform.pay.add' | t">
      <form id="pay-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="rc-fields">
          <rc-field [label]="'platform.pay.amount' | t" [hint]="'platform.pay.amountHint' | t" [error]="state.error('amount')" [required]="true"><input rcInput inputmode="decimal" formControlName="amount" autocomplete="off" /></rc-field>
          <rc-field [label]="'platform.field.currency' | t" [error]="state.error('currency')" [required]="true"><input rcInput maxlength="3" formControlName="currency" autocomplete="off" /></rc-field>
          <rc-field [label]="'platform.pay.paidOn' | t" [error]="state.error('paidOn')" [required]="true"><input rcInput type="date" formControlName="paidOn" /></rc-field>
          <rc-field [label]="'platform.pay.paidUntil' | t" [hint]="'platform.pay.paidUntilHint' | t" [error]="state.error('paidUntil')" [required]="true"><input rcInput type="date" formControlName="paidUntil" /></rc-field>
        </div>
        <rc-field [label]="'platform.pay.reference' | t" [error]="state.error('reference')"><input rcInput formControlName="reference" autocomplete="off" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'platform.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="pay-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'platform.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `.rc-page-head, p { margin: 0; }`,
})
export class ClinicPayments {
  readonly clinic = input.required<ClinicDetail>();
  readonly recorded = output();
  private readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly id = () => this.clinic().id;
  protected readonly payments = resource({ params: this.id, loader: ({ params }) => this.api.payments(params) });
  protected readonly pages = listPages(() => (this.payments.hasValue() ? this.payments.value() : []));
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly form = inject(NonNullableFormBuilder).group({
    amount: ['', [Validators.required, Validators.pattern(/^-?\d{1,9}(\.\d{1,2})?$/)]], currency: ['', [Validators.required, Validators.pattern(/^[A-Z]{3}$/)]], paidOn: ['', Validators.required], paidUntil: ['', Validators.required], reference: [''],
  });
  protected readonly state = new FormState(this.form);
  /** The same for every try of one payment, so it is never entered twice (A-4). */
  private key = '';

  protected open(): void {
    const today = localDay(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone), paid = this.clinic().paidUntil;
    this.key = crypto.randomUUID();
    this.form.reset({ amount: '', currency: this.clinic().currency, paidOn: today, paidUntil: addDays(paid && paid > today ? paid : today, 30), reference: '' });
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const { reference, ...rest } = this.form.getRawValue();
    if ((await this.state.submit(() => this.api.addPayment(this.key, this.id(), { ...rest, reference: reference.trim() || null }))) === undefined) return;
    this.dialog().close();
    this.toasts.success(this.i18n.t('platform.saved'));
    this.payments.reload();
    this.recorded.emit();
  }
}
