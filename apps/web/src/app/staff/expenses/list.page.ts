import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, resource, signal, viewChild } from '@angular/core';
import { localDay } from '@rivecore/domain';
import { EmptyState, Field, Icon, InputDirective, LoadState, Stat, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { ExpenseApi } from '../expense-api';
import { onLiveChange } from '../live';
import { MoneyPipe } from '../money';
import { monthStart } from '../report-frame';
import { ExpenseDetail } from './expense-detail';
import { ExpenseForm } from './expense-form';
import { EXPENSE_STATUS } from './expense-text';

/** What the clinic spends, and what is still to pay (EX-1 to EX-5). */
@Component({
  selector: 'rc-expense-list',
  imports: [BranchPicker, DayPipe, EmptyState, ExpenseDetail, ExpenseForm, Field, Icon, InputDirective, LoadState, MoneyPipe, Stat, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.nav.expenses' | t }}</h1>
      <div class="rc-row"><rc-branch-picker />@if (!clinic.readOnly()) {<button type="button" class="rc-btn rc-btn-primary" [disabled]="!branch.id() || !options.hasValue()" (click)="form().open()"><rc-icon name="plus" />{{ 'staff.expense.add' | t }}</button>}</div></div>
    <p class="rc-muted">{{ 'staff.expense.text' | t }}</p>
    @if (data.hasValue()) {
      @let d = data.value();
      <ul class="rc-stats">
        <li><rc-stat icon="wallet" tone="brand" [value]="d.total | money" [label]="(view() === 'open' ? 'staff.expense.sumShown' : 'staff.expense.sumTime') | t" /></li>
        <li><rc-stat icon="clock" [tone]="d.openCount ? 'warning' : 'success'" [value]="d.open | money" [label]="'staff.expense.toPay' | t: { n: d.openCount }" /></li>
        <li><rc-stat icon="alert" [tone]="late() ? 'danger' : 'plain'" [value]="d.overdue | money" [label]="'staff.expense.status.overdue' | t" /></li>
      </ul>
    }
    <div class="rc-segment" role="group" [attr.aria-label]="'staff.expense.show' | t">
      <button type="button" class="rc-btn" [attr.aria-pressed]="view() === 'all'" (click)="view.set('all')">{{ 'staff.expense.all' | t }}</button>
      <button type="button" class="rc-btn" [attr.aria-pressed]="view() === 'open'" (click)="view.set('open')">{{ 'staff.expense.onlyOpen' | t }}</button>
    </div>
    <div class="rc-fields">
      @if (view() === 'all') {
        <rc-field [label]="'staff.frame.from' | t"><input #a rcInput type="date" [value]="from()" (change)="a.value && from.set(a.value)" /></rc-field>
        <rc-field [label]="'staff.frame.to' | t"><input #b rcInput type="date" [value]="to()" (change)="b.value && to.set(b.value)" /></rc-field>
      }
      <rc-field [label]="'staff.expense.category' | t"><select #c rcInput (change)="category.set(c.value)"><option value="">{{ 'staff.frame.all' | t }}</option>@for (x of options.value()?.categories; track x.code) {<option [value]="x.code">{{ x.name }}</option>}</select></rc-field>
      <rc-field [label]="'staff.expense.payee' | t"><select #p rcInput (change)="payee.set(p.value)"><option value="">{{ 'staff.frame.all' | t }}</option>@for (x of options.value()?.payees; track x.id) {<option [value]="x.id">{{ x.name }}</option>}</select></rc-field>
      <rc-field [label]="'staff.expense.search' | t"><input #s rcInput type="search" maxlength="100" autocomplete="off" (change)="text.set(s.value)" /></rc-field>
    </div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      @if (d.rows.length) {
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.nav.expenses' | t"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.expense.category' | t }}</th><th scope="col">{{ 'staff.expense.day' | t }}</th><th scope="col">{{ 'staff.expense.payee' | t }}</th><th scope="col">{{ 'staff.field.status' | t }}</th><th scope="col" class="rc-num">{{ 'staff.expense.amount' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
          <tbody>@for (e of d.rows; track e.id) {
            <tr [class.gone]="e.status === 'reversed'"><th scope="row">{{ e.category }}@if (e.files) {<rc-icon name="image" /><span class="rc-spoken">, {{ 'staff.expense.receiptCount' | t: { n: e.files } }}</span>}@if (e.note) {<br /><span class="rc-muted note">{{ e.note }}</span>}</th>
              <td class="rc-date">{{ e.day | day }}</td><td>{{ e.payee }}</td>
              <td><span class="rc-badge" [class]="status[e.status].badge"><rc-icon [name]="status[e.status].icon" />{{ status[e.status].label | t }}</span>@if (e.dueOn && e.status !== 'paid' && e.status !== 'reversed') {<br /><span class="rc-muted">{{ 'staff.expense.until' | t: { day: (e.dueOn | day) } }}</span>}</td>
              <td class="rc-num amount">{{ e.amount | money }}@if (e.status === 'partly_paid' || (e.status === 'overdue' && e.due !== e.amount)) {<br /><span class="rc-muted">{{ 'staff.expense.left' | t: { amount: (e.due | money) } }}</span>}</td>
              <td><button type="button" class="rc-btn" [attr.aria-label]="'staff.openLabel' | t: { name: e.category + ', ' + (e.amount | money) }" (click)="detail().show(e.id)">{{ 'staff.open' | t }}</button></td></tr>
          }</tbody></table></div>
        @if (d.count > d.rows.length) {<p class="rc-muted">{{ 'staff.expense.many' | t: { n: d.rows.length, all: d.count } }}</p>}
      } @else {<rc-empty-state icon="wallet" [heading]="'staff.expense.none' | t" [text]="'staff.expense.noneText' | t" />}
    }
    <rc-expense-form [branch]="branch.id()" [today]="today()" [options]="options.value()" (saved)="reload()" />
    <rc-expense-detail [today]="today()" [options]="options.value()" (changed)="reload()" />
  `,
  styles: `.rc-page-head { margin: 0; } .gone .amount { text-decoration: line-through; } .note { font-weight: 400; } th rc-icon { margin-inline-start: var(--rc-space-2); color: var(--rc-text-muted); vertical-align: middle; }`,
})
export default class ExpenseListPage {
  private readonly api = inject(ExpenseApi);
  protected readonly clinic = inject(ClinicStore);
  protected readonly branch = inject(BranchStore);
  protected readonly status = EXPENSE_STATUS;
  protected readonly form = viewChild.required(ExpenseForm);
  protected readonly detail = viewChild.required(ExpenseDetail);
  protected readonly today = computed(() => localDay(new Date(), this.branch.branch()?.timezone ?? 'UTC'));
  protected readonly from = linkedSignal(() => monthStart(this.today()));
  protected readonly to = linkedSignal(() => this.today());
  protected readonly view = signal<'all' | 'open'>('all');
  protected readonly category = signal('');
  protected readonly payee = signal('');
  protected readonly text = signal('');
  protected readonly options = resource({ loader: () => this.api.options() });
  protected readonly data = resource({
    params: () => { const branch = this.branch.id(); return branch ? { branch, search: { from: this.from(), to: this.to(), status: this.view(), category: this.category() || undefined, payeeId: this.payee() || undefined, text: this.text() || undefined } } : undefined; },
    loader: ({ params: p }) => this.api.find(p.branch, p.search),
  });
  protected readonly late = computed(() => this.data.hasValue() && Number(this.data.value().overdue) > 0);

  constructor() {
    onLiveChange(this.branch.id, ['expense.changed'], () => this.data.reload());
  }
  protected reload(): void {
    this.data.reload();
    this.options.reload();
  }
}
