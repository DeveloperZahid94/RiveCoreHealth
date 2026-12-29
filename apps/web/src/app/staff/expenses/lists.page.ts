import { ChangeDetectionStrategy, Component, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { ExpenseOptions } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager, TableCards, TabPage, TabPages } from '@rivecore/ui';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from '../clinic.store';
import { ExpenseApi } from '../expense-api';
import { injectSaved, orNull } from '../forms';
import { AMOUNT, MoneyPipe } from '../money';

type Category = ExpenseOptions['categories'][number];
type Payee = ExpenseOptions['payees'][number];

/** Who the clinic pays, and the categories with a budget for each month (EX-2, EX-7). */
@Component({
  selector: 'rc-expense-lists',
  imports: [Alert, Dialog, Field, Icon, InputDirective, LoadState, MoneyPipe, Pager, ReactiveFormsModule, TableCards, TabPage, TabPages, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <h1 class="rc-page-title">{{ 'staff.expense.lists' | t }}</h1>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      <rc-tabs [label]="'staff.expense.lists' | t">
        <rc-tab-page key="payees" [label]="'staff.expense.payees' | t">
          <div class="rc-card-head"><p class="rc-muted">{{ 'staff.expense.payeesText' | t }}</p>@if (!clinic.readOnly()) {<button type="button" class="rc-btn rc-btn-primary" (click)="editPayee(null)"><rc-icon name="plus" />{{ 'staff.expense.addPayee' | t }}</button>}</div>
          <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.expense.payees' | t"><table class="rc-table">
            <thead><tr><th scope="col">{{ 'staff.field.name' | t }}</th><th scope="col">{{ 'staff.field.phone' | t }}</th><th scope="col">{{ 'staff.field.email' | t }}</th><th scope="col" class="rc-num">{{ 'staff.expense.status.open' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
            <tbody>@for (p of payees.rows(); track p.id) {<tr><th scope="row">{{ p.name }}@if (p.note) {<br /><span class="rc-muted">{{ p.note }}</span>}</th><td>{{ p.phone }}</td><td>{{ p.email }}</td><td class="rc-num">{{ p.due | money }}</td><td>@if (!clinic.readOnly()) {<button type="button" class="rc-btn" [attr.aria-label]="'staff.editLabel' | t: { name: p.name }" (click)="editPayee(p)">{{ 'staff.edit' | t }}</button>}</td></tr>} @empty {<tr><td colspan="5">{{ 'staff.expense.noPayee' | t }}</td></tr>}</tbody></table></div><rc-pager [of]="payees" />
        </rc-tab-page>
        <rc-tab-page key="categories" [label]="'staff.expense.categories' | t">
          <div class="rc-card-head"><p class="rc-muted">{{ 'staff.expense.categoriesText' | t }}</p>@if (mayCategories()) {<button type="button" class="rc-btn rc-btn-primary" (click)="editCategory(null)"><rc-icon name="plus" />{{ 'staff.expense.addCategory' | t }}</button>}</div>
          <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.expense.categories' | t"><table class="rc-table">
            <thead><tr><th scope="col">{{ 'staff.field.name' | t }}</th><th scope="col" class="rc-num">{{ 'staff.expense.budget' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
            <tbody>@for (c of categories.rows(); track c.code) {<tr><th scope="row">{{ c.name }}</th><td class="rc-num">@if (c.budget) {{{ c.budget | money }}}</td><td>@if (mayCategories()) {<button type="button" class="rc-btn" [attr.aria-label]="'staff.editLabel' | t: { name: c.name }" (click)="editCategory(c)">{{ 'staff.edit' | t }}</button>}</td></tr>}</tbody></table></div><rc-pager [of]="categories" />
        </rc-tab-page>
      </rc-tabs>
    }
    <rc-dialog #payeeDialog [heading]="(payee() ? 'staff.expense.editPayee' : 'staff.expense.addPayee') | t">
      <form id="payee-form" class="rc-stack" [formGroup]="payeeForm" (ngSubmit)="savePayee(false)" novalidate>
        @if (payeeState.summary()) {<rc-alert [requestId]="payeeState.requestId()">{{ payeeState.summary() }}</rc-alert>}
        <rc-field [label]="'staff.field.name' | t" [error]="payeeState.error('name')" [required]="true"><input rcInput maxlength="120" formControlName="name" autocomplete="off" /></rc-field>
        <div class="rc-fields"><rc-field [label]="'staff.field.phone' | t" [error]="payeeState.error('phone')"><input rcInput type="tel" maxlength="40" formControlName="phone" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.field.email' | t" [error]="payeeState.error('email')"><input rcInput type="email" maxlength="254" formControlName="email" autocomplete="off" /></rc-field></div>
        <rc-field [label]="'staff.expense.note' | t" [error]="payeeState.error('note')"><input rcInput maxlength="300" formControlName="note" autocomplete="off" /></rc-field>
      </form>
      @if (payee()) {<button rcDialogActions type="button" class="rc-btn" [disabled]="payeeState.busy()" (click)="savePayee(true)">{{ 'staff.archive' | t }}</button>}
      <button rcDialogActions type="button" class="rc-btn" (click)="payeeDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="payee-form" class="rc-btn rc-btn-primary" [disabled]="payeeState.busy()" [attr.aria-busy]="payeeState.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
    <rc-dialog #categoryDialog [heading]="(category() ? 'staff.expense.editCategory' : 'staff.expense.addCategory') | t">
      <form id="category-form" class="rc-stack" [formGroup]="categoryForm" (ngSubmit)="saveCategory(false)" novalidate>
        @if (categoryState.summary()) {<rc-alert [requestId]="categoryState.requestId()">{{ categoryState.summary() }}</rc-alert>}
        <rc-field [label]="'staff.field.name' | t" [error]="categoryState.error('name')" [required]="true"><input rcInput maxlength="60" formControlName="name" autocomplete="off" /></rc-field>
        <rc-field [label]="'staff.expense.budget' | t" [hint]="'staff.expense.budgetHint' | t" [error]="categoryState.error('budget')"><input rcInput inputmode="decimal" formControlName="budget" autocomplete="off" /></rc-field>
      </form>
      @if (category() && category()?.code !== 'salaries') {<button rcDialogActions type="button" class="rc-btn" [disabled]="categoryState.busy()" (click)="saveCategory(true)">{{ 'staff.archive' | t }}</button>}
      <button rcDialogActions type="button" class="rc-btn" (click)="categoryDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="category-form" class="rc-btn rc-btn-primary" [disabled]="categoryState.busy()" [attr.aria-busy]="categoryState.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `th .rc-muted { font-weight: 400; } .rc-page-title { margin: 0; }`,
})
export default class ExpenseListsPage {
  private readonly api = inject(ExpenseApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly notices = injectSaved();
  protected readonly clinic = inject(ClinicStore);
  protected readonly mayCategories = () => this.clinic.can('branch.all') && !this.clinic.readOnly();
  protected readonly data = resource({ loader: () => this.api.options() });
  protected readonly payees = listPages(() => (this.data.hasValue() ? this.data.value().payees : []));
  protected readonly categories = listPages(() => (this.data.hasValue() ? this.data.value().categories : []));
  private readonly payeeDialog = viewChild.required<Dialog>('payeeDialog');
  private readonly categoryDialog = viewChild.required<Dialog>('categoryDialog');

  protected readonly payee = signal<Payee | null>(null);
  protected readonly payeeForm = this.fb.group({ name: ['', Validators.required], phone: [''], email: ['', Validators.email], note: [''] });
  protected readonly payeeState = new FormState(this.payeeForm);
  protected editPayee(p: Payee | null): void {
    this.payee.set(p);
    this.payeeForm.reset({ name: p?.name ?? '', phone: p?.phone ?? '', email: p?.email ?? '', note: p?.note ?? '' });
    this.payeeState.reset();
    this.payeeDialog().open();
  }
  protected async savePayee(archived: boolean): Promise<void> {
    const p = this.payee(), v = this.payeeForm.getRawValue();
    if ((await this.payeeState.submit(() => this.api.savePayee(p?.id ?? null, p?.version ?? 1, { name: v.name, phone: orNull(v.phone), email: orNull(v.email), note: orNull(v.note), archived }))) !== undefined) this.finish(this.payeeDialog());
  }

  protected readonly category = signal<Category | null>(null);
  protected readonly categoryForm = this.fb.group({ name: ['', Validators.required], budget: ['', Validators.pattern(AMOUNT)] });
  protected readonly categoryState = new FormState(this.categoryForm);
  protected editCategory(c: Category | null): void {
    this.category.set(c);
    this.categoryForm.reset({ name: c?.name ?? '', budget: c?.budget ?? '' });
    this.categoryState.reset();
    this.categoryDialog().open();
  }
  protected async saveCategory(archived: boolean): Promise<void> {
    const c = this.category(), v = this.categoryForm.getRawValue();
    if ((await this.categoryState.submit(() => this.api.saveCategory(c?.code ?? null, c?.version ?? 1, { ...v, archived }))) !== undefined) this.finish(this.categoryDialog());
  }
  private finish(dialog: Dialog): void {
    dialog.close();
    this.notices.saved();
    this.data.reload();
  }
}
