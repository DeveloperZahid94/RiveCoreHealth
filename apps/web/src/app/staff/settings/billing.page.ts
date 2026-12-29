import { ChangeDetectionStrategy, Component, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { type NumberKind, PAYMENT_KINDS, type PaymentKind, type Settings } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, TableCards, TabPage, TabPages } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { BillingRules } from './billing-rules';
import { ClinicApi } from '../clinic-api';
import { injectNotices, PAYMENT_LABEL } from './shared';

type NumberFormat = Settings['numbers'][number];
type Tax = Settings['taxes'][number];
type Method = Settings['paymentMethods'][number];
const NUMBER_LABEL: Record<NumberKind, string> = { patient: 'staff.number.patient', invoice: 'staff.number.invoice', receipt: 'staff.number.receipt', purchase_order: 'staff.number.purchaseOrder', prescription: 'staff.number.prescription', credit_note: 'staff.number.creditNote' };

/** Taxes, ways to pay, and how documents are numbered. */
@Component({
  selector: 'rc-billing-settings-page',
  imports: [Alert, BillingRules, Dialog, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, TableCards, TabPage, TabPages, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './billing.page.html',
  styles: `:host { display: block; max-inline-size: 60rem; }`,
})
export default class BillingSettingsPage {
  private readonly api = inject(ClinicApi);
  private readonly notices = injectNotices();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly kinds = PAYMENT_KINDS;
  protected readonly kindLabel = PAYMENT_LABEL;
  protected readonly numberLabel = NUMBER_LABEL;
  protected readonly settings = resource({ loader: () => this.api.settings() });
  protected sample = (n: { prefix: string; digits: number; nextValue: number }) => n.prefix.toUpperCase() + String(n.nextValue).padStart(n.digits, '0');

  private readonly taxDialog = viewChild.required<Dialog>('taxDialog');
  protected readonly tax = signal<Tax | null>(null);
  protected readonly taxForm = this.fb.group({ name: ['', Validators.required], rate: ['', [Validators.required, Validators.pattern(/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/)]] });
  protected readonly taxState = new FormState(this.taxForm);
  protected editTax(tax: Tax | null): void {
    this.tax.set(tax);
    this.taxForm.reset(tax ?? undefined);
    if (tax) this.taxForm.controls.rate.disable();
    else this.taxForm.controls.rate.enable();
    this.taxState.reset();
    this.taxDialog().open();
  }
  protected async saveTax(archived = false): Promise<void> {
    const tax = this.tax(), { name, rate } = this.taxForm.getRawValue();
    this.done(await this.taxState.submit(() => this.api.saveTax(tax?.id ?? null, tax ? { version: tax.version, name, archived } : { name, rate })), this.taxDialog());
  }

  private readonly methodDialog = viewChild.required<Dialog>('methodDialog');
  protected readonly method = signal<Method | null>(null);
  protected readonly methodForm = this.fb.group({ name: ['', Validators.required], kind: ['other' as PaymentKind] });
  protected readonly methodState = new FormState(this.methodForm);
  protected editMethod(method: Method | null): void {
    this.method.set(method);
    this.methodForm.reset(method ?? undefined);
    this.methodState.reset();
    this.methodDialog().open();
  }
  protected async saveMethod(archived = false): Promise<void> {
    const m = this.method(), data = this.methodForm.getRawValue();
    this.done(await this.methodState.submit(() => this.api.savePaymentMethod(m?.id ?? null, m ? { ...data, version: m.version, archived } : data)), this.methodDialog());
  }

  private readonly numberDialog = viewChild.required<Dialog>('numberDialog');
  protected readonly number = signal<NumberFormat | null>(null);
  protected readonly numberForm = this.fb.group({
    prefix: ['', Validators.pattern(/^[A-Za-z0-9/-]{0,10}$/)], digits: [5, [Validators.required, Validators.min(3), Validators.max(10)]], nextValue: [1, [Validators.required, Validators.min(1), Validators.max(9_999_999_999)]],
  });
  protected readonly numberState = new FormState(this.numberForm);
  protected editNumber(n: NumberFormat): void {
    this.number.set(n);
    this.numberForm.reset(n);
    this.numberState.reset();
    this.numberDialog().open();
  }
  protected async saveNumber(): Promise<void> {
    const n = this.number();
    if (n) this.done(await this.numberState.submit(() => this.api.saveNumbers(n.kind, this.numberForm.getRawValue())), this.numberDialog());
  }

  private done(result: unknown, dialog: Dialog): void {
    if (result === undefined) return;
    dialog.close();
    this.notices.saved();
    this.settings.reload();
  }
}
