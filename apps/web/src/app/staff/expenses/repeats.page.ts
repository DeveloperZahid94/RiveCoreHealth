import { ChangeDetectionStrategy, Component, computed, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { ExpenseRepeat, ExpenseRepeatInput } from '@rivecore/contracts';
import { localDay } from '@rivecore/domain';
import { Alert, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { ExpenseApi } from '../expense-api';
import { injectSaved, orNull } from '../forms';
import { AMOUNT, MoneyPipe } from '../money';

type Every = ExpenseRepeatInput['everyMonths'];
const EVERY: { n: Every; label: string }[] = [
  { n: 1, label: 'staff.expense.every1' }, { n: 2, label: 'staff.expense.every2' }, { n: 3, label: 'staff.expense.every3' }, { n: 6, label: 'staff.expense.every6' }, { n: 12, label: 'staff.expense.every12' },
];

/** Rent, internet, insurance: written down by themselves on their day, as still to pay (EX-6). */
@Component({
  selector: 'rc-expense-repeats',
  imports: [Alert, BranchPicker, DayPipe, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, MoneyPipe, Pager, ReactiveFormsModule, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.expense.repeats' | t }}</h1>
      <div class="rc-row"><rc-branch-picker />@if (!clinic.readOnly()) {<button type="button" class="rc-btn rc-btn-primary" [disabled]="!options.hasValue()" (click)="edit(null)"><rc-icon name="plus" />{{ 'staff.expense.addRepeat' | t }}</button>}</div></div>
    <p class="rc-muted">{{ 'staff.expense.repeatsText' | t }}</p>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @if (data.value().length) {
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.expense.repeats' | t"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.expense.category' | t }}</th><th scope="col">{{ 'staff.expense.payee' | t }}</th><th scope="col">{{ 'staff.expense.every' | t }}</th><th scope="col">{{ 'staff.expense.next' | t }}</th><th scope="col" class="rc-num">{{ 'staff.expense.amount' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
          <tbody>@for (r of pages.rows(); track r.id) {<tr><th scope="row">{{ r.category }}@if (r.note) {<br /><span class="rc-muted">{{ r.note }}</span>}</th><td>{{ r.payee }}</td><td>{{ label(r.everyMonths) | t }}</td><td class="rc-date">{{ r.nextOn | day }}</td><td class="rc-num">{{ r.amount | money }}</td>
            <td>@if (!clinic.readOnly()) {<button type="button" class="rc-btn" [attr.aria-label]="'staff.editLabel' | t: { name: r.category + ', ' + (r.amount | money) }" (click)="edit(r)">{{ 'staff.edit' | t }}</button>}</td></tr>}</tbody></table></div><rc-pager [of]="pages" />
      } @else {<rc-empty-state icon="repeat" [heading]="'staff.expense.noRepeat' | t" [text]="'staff.expense.noRepeatText' | t" />}
    }
    <rc-dialog [heading]="(editing() ? 'staff.expense.editRepeat' : 'staff.expense.addRepeat') | t">
      <form id="repeat-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save(false)" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="rc-fields">
          <rc-field [label]="'staff.expense.amount' | t" [error]="state.error('amount')" [required]="true"><input rcInput inputmode="decimal" formControlName="amount" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.expense.category' | t" [error]="state.error('category')" [required]="true"><select rcInput formControlName="category">@for (c of options.value()?.categories; track c.code) {<option [value]="c.code">{{ c.name }}</option>}</select></rc-field>
          <rc-field [label]="'staff.expense.every' | t"><select rcInput formControlName="everyMonths">@for (e of every; track e.n) {<option [ngValue]="e.n">{{ e.label | t }}</option>}</select></rc-field>
          <rc-field [label]="'staff.expense.next' | t" [error]="state.error('nextOn')" [required]="true"><input rcInput type="date" [min]="today()" formControlName="nextOn" /></rc-field>
          <rc-field [label]="'staff.expense.payee' | t"><select rcInput formControlName="payeeId"><option value="">{{ 'staff.expense.nobody' | t }}</option>@for (p of options.value()?.payees; track p.id) {<option [value]="p.id">{{ p.name }}</option>}</select></rc-field>
          <rc-field [label]="'staff.expense.note' | t" [error]="state.error('note')"><input rcInput maxlength="300" formControlName="note" autocomplete="off" /></rc-field>
        </div>
      </form>
      @if (editing()) {<button rcDialogActions type="button" class="rc-btn rc-btn-danger" [disabled]="state.busy()" (click)="save(true)">{{ 'staff.expense.stop' | t }}</button>}
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="repeat-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `.rc-page-head { margin: 0; } th .rc-muted { font-weight: 400; }`,
})
export default class ExpenseRepeatsPage {
  private readonly api = inject(ExpenseApi);
  private readonly notices = injectSaved();
  protected readonly clinic = inject(ClinicStore);
  protected readonly branch = inject(BranchStore);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly every = EVERY;
  protected readonly today = computed(() => localDay(new Date(), this.branch.branch()?.timezone ?? 'UTC'));
  protected readonly options = resource({ loader: () => this.api.options() });
  protected readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.repeats(params) });
  protected readonly pages = listPages(() => (this.data.hasValue() ? this.data.value() : []));
  protected readonly editing = signal<ExpenseRepeat | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({ category: ['', Validators.required], amount: ['', [Validators.required, Validators.pattern(AMOUNT)]], payeeId: [''], note: [''], everyMonths: [1 as Every], nextOn: ['', Validators.required] });
  protected readonly state = new FormState(this.form);
  protected label = (n: number) => EVERY.find((e) => e.n === n)?.label ?? '';

  protected edit(r: ExpenseRepeat | null): void {
    this.editing.set(r);
    this.form.reset(r ? { category: r.categoryCode, amount: r.amount, payeeId: r.payeeId ?? '', note: r.note ?? '', everyMonths: r.everyMonths as Every, nextOn: r.nextOn } : { category: this.options.value()?.categories[0]?.code ?? '', nextOn: this.today() });
    this.state.reset();
    this.dialog().open();
  }
  protected async save(archived: boolean): Promise<void> {
    const branchId = this.branch.id(), r = this.editing(), { note, payeeId, ...v } = this.form.getRawValue();
    if (!branchId || (await this.state.submit(() => this.api.saveRepeat(r?.id ?? null, r?.version ?? 1, { ...v, branchId, note: orNull(note), payeeId: payeeId || null, archived }))) === undefined) return;
    this.dialog().close();
    this.notices.saved();
    this.data.reload();
  }
}
