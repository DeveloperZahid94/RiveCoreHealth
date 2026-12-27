import { ChangeDetectionStrategy, Component, computed, inject, input, output, resource, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { allocate, fromMinor, toMinor } from '@rivecore/domain';
import { Alert, Dialog, Field, InputDirective } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { BranchStore } from '../branch.store';
import { orNull } from '../forms';
import { AMOUNT, MoneyPipe } from '../money';

export interface OpenInvoice { id: string; number: string | null; due: string }

/** One payment for one or several invoices, the oldest first (BL-4). */
@Component({
  selector: 'rc-payment-dialog',
  imports: [Alert, Dialog, Field, InputDirective, MoneyPipe, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="'staff.pay.title' | t">
      <form id="pay-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <p>{{ 'staff.pay.open' | t }} <strong>{{ total() | money }}</strong></p>
        <rc-field [label]="'staff.pay.amount' | t" [error]="state.error('amount')" [required]="true"><input rcInput inputmode="decimal" formControlName="amount" autocomplete="off" /></rc-field>
        <rc-field [label]="'staff.pay.method' | t" [error]="state.error('methodId')" [required]="true"><select rcInput formControlName="methodId">@for (m of methods(); track m.id) {<option [value]="m.id">{{ m.name }}</option>}</select></rc-field>
        @if (cash()) {
          <rc-field [label]="'staff.pay.received' | t" [hint]="'staff.pay.receivedHint' | t"><input rcInput inputmode="decimal" formControlName="received" autocomplete="off" /></rc-field>
          <p role="status">{{ 'staff.pay.change' | t }} <strong>{{ change() | money }}</strong></p>
        } @else {<rc-field [label]="'staff.pay.reference' | t" [error]="state.error('reference')"><input rcInput maxlength="100" formControlName="reference" autocomplete="off" /></rc-field>}
        @if (invoices().length > 1) {
          <div><p>{{ 'staff.pay.shares' | t }}</p><ul>@for (a of shares(); track a.invoiceId) {<li>{{ numberOf(a.invoiceId) }}: {{ a.amount | money }}</li>}</ul></div>
        }
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="pay-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.pay.record' | t }}</button>
    </rc-dialog>
  `,
  styles: `ul { margin: 0; padding-inline-start: var(--rc-space-6); }`,
})
export class PaymentDialog {
  readonly patientId = input.required<string | null>();
  /** What is open, the oldest first. */
  readonly invoices = input.required<OpenInvoice[]>();
  /** The id of the payment. */
  readonly paid = output<string>();
  private readonly api = inject(BillingApi);
  private readonly branch = inject(BranchStore);
  protected readonly dialog = viewChild.required(Dialog);
  private readonly options = resource({ loader: () => this.api.options() });
  protected readonly methods = computed(() => (this.options.hasValue() ? this.options.value().methods : []));
  protected readonly total = computed(() => fromMinor(this.invoices().reduce((all, i) => all + Math.max(0, toMinor(i.due)), 0)));
  private key = '';
  /** More than nothing, and not more than is open. */
  private readonly within = ({ value }: AbstractControl<string>) => {
    if (!AMOUNT.test(value)) return null;
    const n = toMinor(value);
    return n < 1 || n > toMinor(this.total()) ? { min: { min: '0.01' }, max: { max: this.total() } } : null;
  };
  protected readonly form = inject(NonNullableFormBuilder).group({
    amount: ['', [Validators.required, Validators.pattern(AMOUNT), this.within]], methodId: ['', Validators.required], reference: [''], received: [''],
  });
  protected readonly state = new FormState(this.form);
  private readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  protected readonly cash = computed(() => this.methods().find((m) => m.id === this.value().methodId)?.kind === 'cash');
  protected readonly change = computed(() => {
    const { amount = '', received = '' } = this.value();
    return AMOUNT.test(amount) && AMOUNT.test(received) ? fromMinor(Math.max(0, toMinor(received) - toMinor(amount))) : '0';
  });
  protected readonly shares = computed(() => {
    const { amount = '' } = this.value();
    return AMOUNT.test(amount) ? allocate(amount, this.invoices()) : [];
  });
  protected numberOf = (id: string) => this.invoices().find((i) => i.id === id)?.number;

  open(): void {
    this.key = crypto.randomUUID();
    this.form.reset({ amount: this.total(), methodId: this.methods()[0]?.id ?? '' });
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const { amount, methodId, reference } = this.form.getRawValue(), branchId = this.branch.id();
    if (!branchId) return;
    const done = await this.state.submit(() => this.api.pay(this.key, { branchId, patientId: this.patientId(), methodId, amount, reference: this.cash() ? null : orNull(reference), allocations: allocate(amount, this.invoices()) }));
    if (!done) return;
    this.dialog().close();
    this.paid.emit(done.id);
  }
}
