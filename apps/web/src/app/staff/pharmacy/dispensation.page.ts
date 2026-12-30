import { ChangeDetectionStrategy, Component, computed, inject, input, resource, viewChild } from '@angular/core';
import { type AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { fromMinor, toMinor } from '@rivecore/domain';
import { Alert, Dialog, Field, InputDirective, LoadState, TableCards } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { StockApi } from '../stock-api';

/** What was handed out in one go: labels, invoice, and what comes back (PH-8, PH-9). */
@Component({
  selector: 'rc-dispensation-page',
  imports: [Alert, DayPipe, Dialog, Field, InputDirective, LoadState, ReactiveFormsModule, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      <div class="rc-page-head"><div><h1 class="rc-page-title">{{ 'staff.pharmacy.handedOut' | t }}</h1>
        <p><strong>{{ d.head.patient ?? ('staff.pharmacy.counter' | t) }}</strong>&ngsp;<span class="rc-muted">{{ d.head.mrn }} {{ d.day | day }}, {{ d.time }}, {{ d.by }}</span></p></div></div>
      <div class="rc-row">
        @if (d.invoiceId && (store.bills() || store.sells())) {<a class="rc-btn rc-btn-primary" [routerLink]="receipt() ? ['/billing/receipt', receipt()] : ['/billing', d.invoiceId]">{{ (receipt() ? 'staff.pharmacy.receipt' : 'staff.pharmacy.invoice') | t }}@if (!receipt()) { {{ d.invoice }}}</a>}
        <a class="rc-btn" [routerLink]="['/pharmacy/given', d.id, 'labels']">{{ 'staff.pharmacy.labels' | t }}</a>
        @if (returnable().length && !store.readOnly()) {<button type="button" class="rc-btn" (click)="open()">{{ 'staff.pharmacy.takeBack' | t }}</button>}
        <a class="rc-btn" [routerLink]="d.prescriptionId ? ['/pharmacy'] : ['/pharmacy/sale']">{{ (d.prescriptionId ? 'staff.pharmacy.queue' : 'staff.pharmacy.nextSale') | t }}</a>
      </div>
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.stockDoc.items' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.stock.item' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stock.quantity' | t }}</th><th scope="col">{{ 'staff.stock.batch' | t }}</th><th scope="col">{{ 'staff.stock.expires' | t }}</th><th scope="col" class="rc-num">{{ 'staff.pharmacy.back' | t }}</th></tr></thead>
        <tbody>@for (i of d.items; track i.id) {<tr><th scope="row">{{ i.name }}@if (i.substitutionReason) {<br /><span class="rc-muted">{{ 'staff.pharmacy.insteadOf' | t: { reason: i.substitutionReason } }}</span>}</th><td class="rc-num">{{ i.quantity }} {{ i.unit }}</td><td>{{ i.batch }}</td><td class="rc-date">@if (i.expiresOn) {{{ i.expiresOn | day }}}</td><td class="rc-num">{{ i.returned === '0' ? '' : i.returned }}</td></tr>}</tbody></table></div>
    }
    <rc-dialog [heading]="'staff.pharmacy.takeBack' | t">
      <form id="return-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        <p class="rc-muted">{{ 'staff.pharmacy.returnText' | t }}</p>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="rc-stack" formArrayName="quantities">@for (i of returnable(); track i.id; let n = $index) {
          <rc-field [label]="i.name + (i.batch ? ', ' + i.batch : '')" [hint]="'staff.pharmacy.atMost' | t: { n: i.left, unit: i.unit }" [error]="state.error('quantities.' + n)"><input rcInput inputmode="decimal" [formControlName]="n" autocomplete="off" /></rc-field>}</div>
        <rc-field [label]="'staff.pharmacy.reason' | t" [error]="state.error('reason')" [required]="true"><input rcInput maxlength="300" formControlName="reason" autocomplete="off" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="return-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.pharmacy.takeBack' | t }}</button>
    </rc-dialog>
  `,
  styles: `.rc-page-head, p { margin: 0; }`,
})
export default class DispensationPage {
  readonly id = input.required<string>();
  /** The payment of a sale that was just made. */
  readonly receipt = input<string>();
  private readonly api = inject(StockApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly notices = injectSaved();
  private key = '';
  protected readonly store = inject(ClinicStore);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.dispensation(params) });
  protected readonly returnable = computed(() => (this.data.hasValue() ? this.data.value().items : []).map((i) => ({ ...i, left: fromMinor(toMinor(i.quantity) - toMinor(i.returned)).replace(/\.00$/, '') })).filter((i) => toMinor(i.left) > 0));
  protected readonly form = this.fb.group({ quantities: this.fb.array<string>([], (c: AbstractControl<string[]>) => (c.value.some((q) => q) ? null : { required: true })), reason: ['', Validators.required] });
  protected readonly state = new FormState(this.form);

  protected open(): void {
    const { quantities, reason } = this.form.controls;
    this.key = crypto.randomUUID();
    quantities.clear();
    for (const i of this.returnable()) quantities.push(this.fb.control(this.returnable().length === 1 ? i.left : '', [Validators.pattern(/^\d{1,7}(\.\d{1,2})?$/), (c: AbstractControl<string>) => (/^\d+(\.\d{1,2})?$/.test(c.value) && toMinor(c.value) > toMinor(i.left) ? { min: { min: '0' }, max: { max: i.left } } : null)]));
    reason.reset();
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const v = this.form.getRawValue(), lines = this.returnable().map((i, n) => ({ id: i.id, quantity: v.quantities[n] })).filter((l) => l.quantity && Number(l.quantity) > 0);
    if (!(await this.state.submit(() => this.api.takeBack(this.key, this.id(), { reason: v.reason, lines })))) return;
    this.dialog().close();
    this.notices.saved();
    this.data.reload();
  }
}
