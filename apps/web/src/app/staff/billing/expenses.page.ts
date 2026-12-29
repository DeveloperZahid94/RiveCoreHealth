import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { EXPENSE_CATEGORIES, type ExpenseCategory, type Expenses } from '@rivecore/contracts';
import { localDay } from '@rivecore/domain';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, TableCards } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BillingApi } from '../billing-api';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { injectSaved, orNull } from '../forms';
import { AMOUNT, MoneyPipe } from '../money';
import { monthStart } from '../report-frame';
import { EXPENSE_LABEL } from './billing-text';

type Expense = Expenses['rows'][number];

/** What the clinic spends, for the profit estimate (BL-9). */
@Component({
  selector: 'rc-expenses-page',
  imports: [Alert, BranchPicker, DayPipe, Dialog, Field, Icon, InputDirective, LoadState, MoneyPipe, ReactiveFormsModule, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.expense.title' | t }}</h1>
      <div class="rc-row"><rc-branch-picker />@if (!clinic.readOnly()) {<button type="button" class="rc-btn rc-btn-primary" [disabled]="!branch.id()" (click)="ask()"><rc-icon name="plus" />{{ 'staff.expense.add' | t }}</button>}</div></div>
    <p class="rc-muted">{{ 'staff.expense.text' | t }}</p>
    <div class="rc-fields">
      <rc-field [label]="'staff.frame.from' | t"><input #a rcInput type="date" [value]="from()" (change)="a.value && from.set(a.value)" /></rc-field>
      <rc-field [label]="'staff.frame.to' | t"><input #b rcInput type="date" [value]="to()" (change)="b.value && to.set(b.value)" /></rc-field>
    </div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      <p>{{ 'staff.bill.total' | t }} <strong>{{ d.total | money }}</strong></p>
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.expense.title' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.bill.day' | t }}</th><th scope="col">{{ 'staff.expense.category' | t }}</th><th scope="col">{{ 'staff.expense.note' | t }}</th><th scope="col">{{ 'staff.pay.method' | t }}</th><th scope="col" class="rc-num">{{ 'staff.pay.amount' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
        <tbody>@for (e of d.rows; track e.id) {
          <tr [class.reversed]="e.reversed"><td class="rc-date">{{ e.day | day }}</td><th scope="row">{{ label[e.category] | t }}</th><td>{{ e.note }}<br /><span class="rc-muted">{{ e.by }}</span></td><td>{{ e.method }}</td><td class="rc-num amount">{{ e.amount | money }}</td>
            <td>@if (e.reversed) {<span class="rc-badge">{{ 'staff.expense.reversed' | t }}</span>} @else if (!clinic.readOnly()) {<button type="button" class="rc-btn" [attr.aria-label]="('staff.expense.reverse' | t) + ': ' + (label[e.category] | t) + ', ' + (e.amount | money)" (click)="askReverse(e)">{{ 'staff.expense.reverse' | t }}</button>}</td></tr>
        } @empty {<tr><td colspan="6">{{ 'staff.expense.none' | t }}</td></tr>}</tbody></table></div>
    }
    <rc-dialog #addDialog [heading]="'staff.expense.add' | t">
      <form id="expense-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="rc-fields">
          <rc-field [label]="'staff.bill.day' | t" [error]="state.error('day')" [required]="true"><input rcInput type="date" [max]="today()" formControlName="day" /></rc-field>
          <rc-field [label]="'staff.expense.category' | t"><select rcInput formControlName="category">@for (c of categories; track c) {<option [value]="c">{{ label[c] | t }}</option>}</select></rc-field>
          <rc-field [label]="'staff.pay.amount' | t" [error]="state.error('amount')" [required]="true"><input rcInput inputmode="decimal" formControlName="amount" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.pay.method' | t" [error]="state.error('methodId')" [required]="true"><select rcInput formControlName="methodId">@for (m of methods(); track m.id) {<option [value]="m.id">{{ m.name }}</option>}</select></rc-field>
        </div>
        <rc-field [label]="'staff.expense.note' | t" [error]="state.error('note')"><input rcInput maxlength="300" formControlName="note" autocomplete="off" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="addDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="expense-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
    <rc-dialog #reverseDialog [heading]="'staff.expense.reverse' | t">
      <p>{{ 'staff.expense.reverseText' | t }}</p>
      <button rcDialogActions type="button" class="rc-btn" (click)="reverseDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="button" class="rc-btn rc-btn-danger" [disabled]="reversing.busy()" (click)="reverse()">{{ 'staff.expense.reverse' | t }}</button>
    </rc-dialog>
  `,
  styles: `.rc-page-head { margin: 0; } .reversed .amount { text-decoration: line-through; }`,
})
export default class ExpensesPage {
  private readonly api = inject(BillingApi);
  private readonly notices = injectSaved();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly clinic = inject(ClinicStore);
  protected readonly branch = inject(BranchStore);
  protected readonly categories = EXPENSE_CATEGORIES;
  protected readonly label = EXPENSE_LABEL;
  protected readonly today = computed(() => localDay(new Date(), this.branch.branch()?.timezone ?? 'UTC'));
  protected readonly from = linkedSignal(() => monthStart(this.today()));
  protected readonly to = linkedSignal(() => this.today());
  protected readonly data = resource({ params: () => { const branch = this.branch.id(); return branch ? { branch, from: this.from(), to: this.to() } : undefined; }, loader: ({ params: p }) => this.api.expenses(p.branch, p.from, p.to) });
  private readonly options = resource({ loader: () => this.api.options() });
  protected readonly methods = computed(() => (this.options.hasValue() ? this.options.value().methods : []));

  private readonly addDialog = viewChild.required<Dialog>('addDialog');
  private readonly reverseDialog = viewChild.required<Dialog>('reverseDialog');
  private key = '';
  protected readonly form = this.fb.group({ day: ['', Validators.required], category: ['rent' as ExpenseCategory], amount: ['', [Validators.required, Validators.pattern(AMOUNT)]], methodId: ['', Validators.required], note: [''] });
  protected readonly state = new FormState(this.form);
  protected ask(): void {
    this.key = crypto.randomUUID();
    this.form.reset({ day: this.today(), methodId: this.methods()[0]?.id ?? '' });
    this.state.reset();
    this.addDialog().open();
  }
  protected async save(): Promise<void> {
    const branchId = this.branch.id(), { note, ...v } = this.form.getRawValue();
    if (!branchId || !(await this.state.submit(() => this.api.addExpense(this.key, { ...v, branchId, note: orNull(note) })))) return;
    this.finish(this.addDialog());
  }
  private readonly wrong = signal<Expense | null>(null);
  protected readonly reversing = new FormState(this.fb.group({}));
  protected askReverse(e: Expense): void {
    this.wrong.set(e);
    this.reverseDialog().open();
  }
  protected async reverse(): Promise<void> {
    const e = this.wrong();
    if (!e) return;
    if ((await this.reversing.submit(() => this.api.reverseExpense(e.id))) === undefined) {
      this.reverseDialog().close();
      return void this.notices.failed(new Error(this.reversing.summary()));
    }
    this.finish(this.reverseDialog());
  }
  private finish(dialog: Dialog): void {
    dialog.close();
    this.notices.saved();
    this.data.reload();
  }
}
