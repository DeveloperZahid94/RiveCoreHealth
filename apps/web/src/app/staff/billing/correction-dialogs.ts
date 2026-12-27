import { ChangeDetectionStrategy, Component, computed, inject, input, output, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Invoice } from '@rivecore/contracts';
import { fromMinor, toMinor } from '@rivecore/domain';
import { Alert, Dialog, Field, InputDirective } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { BranchStore } from '../branch.store';
import { AMOUNT, MoneyPipe } from '../money';

type Payment = Invoice['payments'][number];

/** After an invoice is issued: take some of it back, give money back, undo a payment (BL-5, F-3, F-4). */
@Component({
  selector: 'rc-correction-dialogs',
  imports: [Alert, Dialog, Field, InputDirective, MoneyPipe, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog #creditDialog [heading]="'staff.credit.title' | t">
      <form id="credit-form" class="rc-stack" [formGroup]="credit" (ngSubmit)="saveCredit()" novalidate>
        <p class="rc-muted">{{ 'staff.credit.text' | t }}</p>
        @if (creditState.summary()) {<rc-alert [requestId]="creditState.requestId()">{{ creditState.summary() }}</rc-alert>}
        <div formArrayName="amounts" class="rc-stack">
          @for (l of lines(); track l.id; let n = $index) {<rc-field [label]="l.name" [hint]="'staff.credit.left' | t: { amount: (l.left | money) }" [error]="creditState.error('amounts.' + n)"><input rcInput inputmode="decimal" [formControlName]="n" autocomplete="off" /></rc-field>}
        </div>
        <div><button type="button" class="rc-btn" (click)="all()">{{ 'staff.credit.all' | t }}</button></div>
        <rc-field [label]="'staff.bill.reason' | t" [error]="creditState.error('reason')" [required]="true"><input rcInput maxlength="300" formControlName="reason" autocomplete="off" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="creditDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="credit-form" class="rc-btn rc-btn-primary" [disabled]="creditState.busy()" [attr.aria-busy]="creditState.busy()">{{ 'staff.credit.issue' | t }}</button>
    </rc-dialog>
    <rc-dialog #refundDialog [heading]="(kind() === 'refund' ? 'staff.refund.title' : 'staff.refund.correct') | t">
      <form id="refund-form" class="rc-stack" [formGroup]="refund" (ngSubmit)="saveRefund()" novalidate>
        <p class="rc-muted">{{ (kind() === 'refund' ? 'staff.refund.text' : 'staff.refund.correctText') | t: { number: payment()?.number ?? '' } }}</p>
        @if (refundState.summary()) {<rc-alert [requestId]="refundState.requestId()">{{ refundState.summary() }}</rc-alert>}
        <rc-field [label]="'staff.pay.amount' | t" [error]="refundState.error('amount')" [required]="true"><input rcInput inputmode="decimal" formControlName="amount" autocomplete="off" /></rc-field>
        @if (kind() === 'refund') {<rc-field [label]="'staff.pay.method' | t"><select rcInput formControlName="methodId">@for (m of methods(); track m.id) {<option [value]="m.id">{{ m.name }}</option>}</select></rc-field>}
        <rc-field [label]="'staff.bill.reason' | t" [error]="refundState.error('reason')" [required]="true"><input rcInput maxlength="300" formControlName="reason" autocomplete="off" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="refundDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="refund-form" class="rc-btn rc-btn-primary" [disabled]="refundState.busy()" [attr.aria-busy]="refundState.busy()">{{ (kind() === 'refund' ? 'staff.refund.give' : 'staff.refund.correct') | t }}</button>
    </rc-dialog>
  `,
})
export class CorrectionDialogs {
  readonly invoice = input.required<Invoice>();
  readonly changed = output();
  private readonly api = inject(BillingApi);
  private readonly branch = inject(BranchStore);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly creditDialog = viewChild.required<Dialog>('creditDialog');
  private readonly refundDialog = viewChild.required<Dialog>('refundDialog');
  private readonly options = resource({ loader: () => this.api.options() });
  protected readonly methods = computed(() => (this.options.hasValue() ? this.options.value().methods : []));
  private key = '';

  protected readonly lines = signal<{ id: string; name: string; left: string }[]>([]);
  protected readonly credit = this.fb.group({ amounts: this.fb.array<string>([]), reason: ['', Validators.required] });
  protected readonly creditState = new FormState(this.credit);
  openCredit(): void {
    this.key = crypto.randomUUID();
    this.lines.set(this.invoice().items.map((i) => ({ id: i.id, name: i.name, left: fromMinor(toMinor(i.total) - toMinor(i.credited)) })).filter((l) => toMinor(l.left) > 0));
    this.credit.controls.amounts.clear();
    this.lines().forEach(() => this.credit.controls.amounts.push(this.fb.control('', Validators.pattern(AMOUNT))));
    this.credit.controls.reason.reset();
    this.creditState.reset();
    this.creditDialog().open();
  }
  protected all = () => this.credit.controls.amounts.setValue(this.lines().map((l) => l.left));
  protected async saveCredit(): Promise<void> {
    const { amounts, reason } = this.credit.getRawValue();
    const items = this.lines().map((l, n) => ({ itemId: l.id, amount: amounts[n] })).filter((i) => i.amount && !(AMOUNT.test(i.amount) && toMinor(i.amount) === 0));
    if (!(await this.creditState.submit(() => this.api.credit(this.key, this.invoice().id, { reason, items })))) return;
    this.creditDialog().close();
    this.changed.emit();
  }

  protected readonly kind = signal<'refund' | 'correction'>('refund');
  protected readonly payment = signal<Payment | null>(null);
  protected readonly refund = this.fb.group({ amount: ['', [Validators.required, Validators.pattern(AMOUNT)]], methodId: [''], reason: ['', Validators.required] });
  protected readonly refundState = new FormState(this.refund);
  /** Without a payment: what was paid too much, from the payment that has most left. */
  openRefund(wrong?: Payment): void {
    const p = wrong ?? [...this.invoice().payments].sort((a, b) => toMinor(b.left) - toMinor(a.left))[0];
    if (!p) return;
    this.key = crypto.randomUUID();
    this.kind.set(wrong ? 'correction' : 'refund');
    this.payment.set(p);
    this.refund.reset({ amount: wrong ? p.left : fromMinor(Math.min(toMinor(p.left), -toMinor(this.invoice().due))), methodId: this.methods()[0]?.id ?? '', reason: '' });
    this.refundState.reset();
    this.refundDialog().open();
  }
  protected async saveRefund(): Promise<void> {
    const { amount, methodId, reason } = this.refund.getRawValue(), kind = this.kind(), payment = this.payment(), branchId = this.branch.id();
    if (!payment || !branchId) return;
    if (!(await this.refundState.submit(() => this.api.refund(this.key, payment.id, { invoiceId: this.invoice().id, branchId, amount, reason, kind, methodId: kind === 'refund' ? methodId : null })))) return;
    this.refundDialog().close();
    this.changed.emit();
  }
}
