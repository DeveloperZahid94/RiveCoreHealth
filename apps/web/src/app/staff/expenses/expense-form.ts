import { ChangeDetectionStrategy, Component, inject, input, output, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { ExpenseOptions } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { ExpenseApi } from '../expense-api';
import { orNull } from '../forms';
import { AMOUNT } from '../money';
import { FILE_TYPES, PatientApi } from '../patient-api';

type Paid = 'now' | 'part' | 'later';

/** A new expense: what, how much, to whom, and whether it is paid. With a photo of the receipt. */
@Component({
  selector: 'rc-expense-form',
  imports: [Alert, Dialog, Field, Icon, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="'staff.expense.add' | t">
      <form id="expense-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="rc-fields">
          <rc-field [label]="'staff.expense.amount' | t" [error]="state.error('amount')" [required]="true"><input rcInput inputmode="decimal" formControlName="amount" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.expense.category' | t" [error]="state.error('category')" [required]="true"><select rcInput formControlName="category">@for (c of options()?.categories; track c.code) {<option [value]="c.code">{{ c.name }}</option>}</select></rc-field>
          <rc-field [label]="'staff.expense.day' | t" [error]="state.error('day')" [required]="true"><input rcInput type="date" [max]="today()" formControlName="day" /></rc-field>
          <rc-field [label]="'staff.expense.payee' | t"><select rcInput formControlName="payeeId"><option value="">{{ 'staff.expense.nobody' | t }}</option>@for (p of options()?.payees; track p.id) {<option [value]="p.id">{{ p.name }}</option>}</select></rc-field>
        </div>
        <rc-field [label]="'staff.expense.note' | t" [error]="state.error('note')"><input rcInput maxlength="300" formControlName="note" autocomplete="off" /></rc-field>
        <fieldset class="rc-group"><legend>{{ 'staff.expense.isPaid' | t }}</legend>
          <div class="rc-segment">@for (p of ways; track p.key) {<button type="button" class="rc-btn" [attr.aria-pressed]="paid() === p.key" (click)="paid.set(p.key)">{{ p.label | t }}</button>}</div></fieldset>
        <div class="rc-fields">
          @if (paid() === 'part') {<rc-field [label]="'staff.expense.paidNow' | t" [error]="state.error('paidNow')" [required]="true"><input rcInput inputmode="decimal" formControlName="paidNow" autocomplete="off" /></rc-field>}
          @if (paid() !== 'later') {<rc-field [label]="'staff.expense.method' | t" [error]="state.error('methodId')" [required]="true"><select rcInput formControlName="methodId">@for (m of options()?.methods; track m.id) {<option [value]="m.id">{{ m.name }}</option>}</select></rc-field>}
          @if (paid() !== 'now') {<rc-field [label]="'staff.expense.dueOn' | t" [error]="state.error('dueOn')"><input rcInput type="date" formControlName="dueOn" /></rc-field>}
          <rc-field [label]="'staff.expense.reference' | t" [error]="state.error('reference')"><input rcInput maxlength="60" formControlName="reference" autocomplete="off" /></rc-field>
        </div>
        <div class="rc-row"><input #file type="file" class="rc-spoken" tabindex="-1" aria-hidden="true" [accept]="types" (change)="take(file)" />
          <button type="button" class="rc-btn" [disabled]="loading() || files().length >= 5" [attr.aria-busy]="loading()" (click)="file.click()"><rc-icon name="image" />{{ 'staff.expense.addReceipt' | t }}</button>
          <span class="rc-muted" role="status">@if (files().length) {{{ 'staff.expense.receiptCount' | t: { n: files().length } }}}</span></div>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="expense-form" class="rc-btn rc-btn-primary" [disabled]="state.busy() || loading()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
})
export class ExpenseForm {
  readonly branch = input<string>();
  readonly today = input.required<string>();
  readonly options = input<ExpenseOptions>();
  readonly saved = output();
  private readonly api = inject(ExpenseApi);
  private readonly uploads = inject(PatientApi);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly types = FILE_TYPES;
  protected readonly ways: { key: Paid; label: string }[] = [{ key: 'now', label: 'staff.expense.paidAll' }, { key: 'part', label: 'staff.expense.paidPart' }, { key: 'later', label: 'staff.expense.paidLater' }];
  protected readonly paid = signal<Paid>('now');
  protected readonly files = signal<string[]>([]);
  protected readonly loading = signal(false);
  protected readonly form = inject(NonNullableFormBuilder).group({
    day: ['', Validators.required], category: ['', Validators.required], amount: ['', [Validators.required, Validators.pattern(AMOUNT)]], payeeId: [''], note: [''], methodId: [''], paidNow: ['', Validators.pattern(AMOUNT)], dueOn: [''], reference: [''],
  });
  protected readonly state = new FormState(this.form);
  private key = '';

  open(): void {
    const o = this.options();
    this.key = crypto.randomUUID();
    this.form.reset({ day: this.today(), category: o?.categories[0]?.code ?? '', methodId: o?.methods[0]?.id ?? '' });
    this.state.reset();
    this.paid.set('now');
    this.files.set([]);
    this.dialog().open();
  }
  protected async take(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.loading.set(true);
    try {
      const id = await this.uploads.upload(file);
      this.files.update((all) => [...all, id]);
    } catch (e) {
      this.state.summary.set((e as Error).message);
    } finally {
      this.loading.set(false);
    }
  }
  protected async save(): Promise<void> {
    const branchId = this.branch(), paid = this.paid(), v = this.form.getRawValue();
    if (!branchId) return;
    // Needed only when they are on the screen.
    if (paid === 'part' && !v.paidNow) this.form.controls.paidNow.setErrors({ required: true });
    else this.form.controls.paidNow.updateValueAndValidity();
    const done = await this.state.submit(() => this.api.add(this.key, {
      branchId, day: v.day, category: v.category, amount: v.amount, payeeId: v.payeeId || null, note: orNull(v.note), reference: orNull(v.reference), fileIds: this.files(),
      methodId: paid === 'later' ? null : v.methodId, paidNow: paid === 'part' ? v.paidNow : null, dueOn: paid === 'now' ? null : v.dueOn || null,
    }));
    if (!done) return;
    this.dialog().close();
    this.saved.emit();
  }
}
