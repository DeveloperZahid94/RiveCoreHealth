import { ChangeDetectionStrategy, Component, computed, inject, input, output, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { ExpenseOptions } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { ClinicStore } from '../clinic.store';
import { ExpenseApi } from '../expense-api';
import { injectSaved, orNull } from '../forms';
import { AMOUNT, MoneyPipe } from '../money';
import { FILE_TYPES, PatientApi } from '../patient-api';
import { PrivateImage } from '../private-image';
import { EXPENSE_STATUS } from './expense-text';

/** One expense: what was paid, what is still to pay, its receipts. Mistakes are reversed, never edited. */
@Component({
  selector: 'rc-expense-detail',
  imports: [Alert, DayPipe, Dialog, Field, Icon, InputDirective, LoadState, MoneyPipe, PrivateImage, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="'staff.expense.one' | t" [wide]="true" (closed)="id.set(null)">
      @if (id()) {<rc-load-state [of]="data" />}
      @if (id() && data.hasValue()) {
        @let e = data.value();
        <div class="rc-stack">
          <div class="rc-card-head"><p class="amount">{{ e.amount | money }}</p><span class="rc-badge" [class]="status[e.status].badge"><rc-icon [name]="status[e.status].icon" />{{ status[e.status].label | t }}</span></div>
          <dl class="rc-facts">
            <div><dt>{{ 'staff.expense.category' | t }}</dt><dd>{{ e.category }}</dd></div><div><dt>{{ 'staff.expense.day' | t }}</dt><dd>{{ e.day | day }}</dd></div>
            @if (e.payee) {<div><dt>{{ 'staff.expense.payee' | t }}</dt><dd>{{ e.payee }}</dd></div>}
            @if (e.dueOn) {<div><dt>{{ 'staff.expense.dueOn' | t }}</dt><dd>{{ e.dueOn | day }}</dd></div>}
            @if (e.reference) {<div><dt>{{ 'staff.expense.reference' | t }}</dt><dd>{{ e.reference }}</dd></div>}
            <div><dt>{{ 'staff.expense.by' | t }}</dt><dd>{{ e.by }}</dd></div>
            @if (e.note) {<div><dt>{{ 'staff.expense.note' | t }}</dt><dd>{{ e.note }}</dd></div>}
          </dl>
          @if (e.reversal; as r) {<rc-alert kind="info">{{ 'staff.expense.reversedBy' | t: { name: r.by, day: (r.day | day) } }}@if (r.reason) { {{ r.reason }}}</rc-alert>}
          @if (e.source === 'payroll') {<rc-alert kind="info">{{ 'staff.expense.fromPayroll' | t }}</rc-alert>}
          @if (e.payments.length) {
            <section><h3>{{ 'staff.expense.payments' | t }}</h3>
              <ul class="lines">@for (p of e.payments; track p.id) {<li [class.gone]="p.reversed"><span>{{ p.day | day }}, {{ p.method }}@if (p.note) {, {{ p.note }}}</span><strong>{{ p.amount | money }}</strong>
                @if (p.reversed) {<span class="rc-badge">{{ 'staff.expense.status.reversed' | t }}</span>} @else if (may() && e.source !== 'payroll') {<button type="button" class="rc-btn rc-btn-quiet" [disabled]="work.busy()" (click)="takeBack(p.id)">{{ 'staff.expense.takeBack' | t }}</button>}</li>}</ul></section>
          }
          @if (work.summary()) {<rc-alert [requestId]="work.requestId()">{{ work.summary() }}</rc-alert>}
          @if (may() && open()) {
            <form class="rc-stack sunken" [formGroup]="form" (ngSubmit)="pay(e.id)" novalidate>
              <h3>{{ 'staff.expense.payRest' | t: { amount: (e.due | money) } }}</h3>
              <div class="rc-fields">
                <rc-field [label]="'staff.expense.amount' | t" [error]="work.error('amount')" [required]="true"><input rcInput inputmode="decimal" formControlName="amount" autocomplete="off" /></rc-field>
                <rc-field [label]="'staff.expense.method' | t" [error]="work.error('methodId')" [required]="true"><select rcInput formControlName="methodId">@for (m of options()?.methods; track m.id) {<option [value]="m.id">{{ m.name }}</option>}</select></rc-field>
                <rc-field [label]="'staff.expense.day' | t" [error]="work.error('day')" [required]="true"><input rcInput type="date" [max]="today()" formControlName="day" /></rc-field>
              </div>
              <div><button class="rc-btn rc-btn-primary" [disabled]="work.busy()" [attr.aria-busy]="work.busy()">{{ 'staff.expense.pay' | t }}</button></div>
            </form>
          }
          <section class="rc-stack"><h3>{{ 'staff.expense.receipts' | t }}</h3>
            <ul class="receipts">@for (r of e.receipts; track r.id) {<li>
              @if (r.mime.startsWith('image/')) {<rc-private-image [path]="'expense-receipts/' + r.id" [alt]="'staff.expense.receipt' | t: { n: $index + 1 }" empty="image" />} @else {<rc-icon name="file" />}
              <button type="button" class="rc-btn" (click)="openReceipt(r.id)">{{ 'staff.expense.openReceipt' | t: { n: $index + 1 } }}</button>
              @if (may()) {<button type="button" class="rc-btn rc-btn-quiet" [disabled]="work.busy()" (click)="removeReceipt(r.id)">{{ 'staff.expense.removeReceipt' | t: { n: $index + 1 } }}</button>}</li>} @empty {<li class="rc-muted">{{ 'staff.expense.noReceipt' | t }}</li>}</ul>
            @if (may() && e.receipts.length < 5) {<div><input #file type="file" class="rc-spoken" tabindex="-1" aria-hidden="true" [accept]="types" (change)="addReceipt(e.id, file)" /><button type="button" class="rc-btn" [disabled]="work.busy()" (click)="file.click()"><rc-icon name="image" />{{ 'staff.expense.addReceipt' | t }}</button></div>}
          </section>
          @if (may() && e.status !== 'reversed' && e.source !== 'payroll') {
            <details><summary class="rc-btn">{{ 'staff.expense.wrong' | t }}</summary>
              <div class="rc-stack sunken"><p>{{ 'staff.expense.reverseText' | t }}</p><rc-field [label]="'staff.expense.reason' | t"><input #why rcInput maxlength="300" autocomplete="off" /></rc-field>
                <div><button type="button" class="rc-btn rc-btn-danger" [disabled]="work.busy()" (click)="reverse(e.id, why.value)">{{ 'staff.expense.reverse' | t }}</button></div></div></details>
          }
        </div>
      }
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.close' | t }}</button>
    </rc-dialog>
  `,
  styles: `
    .amount { font-size: var(--rc-text-2xl); font-weight: 700; letter-spacing: -0.02em; } h3 { font-size: var(--rc-text-md); }
    ul { display: grid; gap: var(--rc-space-2); margin: 0; padding: 0; list-style: none; }
    li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-3); } .lines li { min-block-size: var(--rc-target); border-block-end: 1px solid var(--rc-border); } .lines li > span:first-child { flex: 1 1 12rem; }
    .gone strong { text-decoration: line-through; } .sunken { padding: var(--rc-space-4); border-radius: var(--rc-radius-card); background: var(--rc-surface-sunken); } summary { inline-size: fit-content; list-style: none; } details[open] summary { margin-block-end: var(--rc-space-3); }
  `,
})
export class ExpenseDetail {
  readonly today = input.required<string>();
  readonly options = input<ExpenseOptions>();
  readonly changed = output();
  private readonly api = inject(ExpenseApi);
  private readonly uploads = inject(PatientApi);
  private readonly notices = injectSaved();
  private readonly clinic = inject(ClinicStore);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly status = EXPENSE_STATUS;
  protected readonly types = FILE_TYPES;
  protected readonly id = signal<string | null>(null);
  protected readonly data = resource({ params: () => this.id() ?? undefined, loader: async ({ params }) => {
    const e = await this.api.one(params);
    this.form.reset({ amount: e.due, day: this.today(), methodId: this.options()?.methods[0]?.id ?? '' });
    return e;
  } });
  protected readonly may = computed(() => !this.clinic.readOnly());
  protected readonly open = computed(() => this.data.hasValue() && ['open', 'overdue', 'partly_paid'].includes(this.data.value().status));
  protected readonly form = inject(NonNullableFormBuilder).group({ amount: ['', [Validators.required, Validators.pattern(AMOUNT)]], day: ['', Validators.required], methodId: ['', Validators.required] });
  protected readonly work = new FormState(this.form);
  private key = '';

  show(id: string): void {
    this.key = crypto.randomUUID();
    this.work.reset();
    this.id.set(id);
    this.dialog().open();
  }
  protected pay = (id: string) => this.run(() => this.api.pay(this.key, id, { ...this.form.getRawValue(), note: null }));
  protected takeBack = (payment: string) => this.act(() => this.api.takeBack(payment));
  protected reverse = (id: string, reason: string) => this.act(() => this.api.reverse(id, orNull(reason)));
  protected removeReceipt = (id: string) => this.act(() => this.api.removeReceipt(id));
  protected addReceipt(id: string, input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (file) void this.act(async () => this.api.addReceipt(id, await this.uploads.upload(file)));
  }
  /** Opened with the person's own access; the address of the picture works in this window only. */
  protected async openReceipt(receipt: string): Promise<void> {
    const blob = await this.uploads.file(`expense-receipts/${receipt}`).catch((e: unknown) => void this.notices.failed(e));
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  private async run(work: () => Promise<unknown>): Promise<void> {
    if ((await this.work.submit(work)) === undefined) return;
    this.finish();
  }
  /** What does not need the payment form: its fields are not checked. */
  private async act(work: () => Promise<unknown>): Promise<void> {
    if (this.work.busy()) return;
    this.work.reset();
    this.work.busy.set(true);
    try {
      await work();
      this.finish();
    } catch (e) {
      this.work.summary.set((e as Error).message);
    } finally {
      this.work.busy.set(false);
    }
  }
  private finish(): void {
    this.key = crypto.randomUUID();
    this.notices.saved();
    this.data.reload();
    this.changed.emit();
  }
}
