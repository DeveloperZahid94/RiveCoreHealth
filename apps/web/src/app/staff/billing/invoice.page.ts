import { ChangeDetectionStrategy, Component, computed, inject, input, resource, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Invoice } from '@rivecore/contracts';
import { toMinor } from '@rivecore/domain';
import { Alert, Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BillingApi } from '../billing-api';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { onLiveChange } from '../live';
import { MoneyPipe } from '../money';
import { INVOICE_STATUS } from './billing-text';
import { CorrectionDialogs } from './correction-dialogs';
import { InvoiceEditor } from './invoice-editor';
import { InvoiceSheet } from './invoice-sheet';
import { PaymentDialog } from './payment-dialog';

/** One invoice from draft to paid, on one page (docs 7.5). */
@Component({
  selector: 'rc-invoice-page',
  imports: [Alert, CorrectionDialogs, DayPipe, Icon, InvoiceEditor, InvoiceSheet, LoadState, MoneyPipe, PaymentDialog, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let i = data.value(); @let s = status[i.status];
      <div class="rc-page-head"><div><h1 class="rc-page-title">{{ i.number ? ('staff.bill.numbered' | t: { n: i.number }) : ('staff.bill.draft' | t) }}</h1>
        <p>@if (i.patient; as p) {@if (clinic.can('patient.view') && clinic.bills()) {<a class="patient" [routerLink]="['/patients', p.id, 'billing']">{{ p.fullName }}</a>} @else {<strong>{{ p.fullName }}</strong>}&ngsp;<span class="rc-muted">{{ p.mrn }}</span>} @else {{{ 'staff.bill.counter' | t }}}<span class="rc-muted">@if (i.visitDay) { · {{ 'staff.bill.visitOf' | t: { day: (i.visitDay | day), name: i.practitioner ?? '' } }}}</span></p></div>
        <span class="rc-badge" [class]="s.badge"><rc-icon [name]="s.icon" />{{ s.label | t }}</span></div>
      @if (i.status === 'draft' && writes()) {<rc-invoice-editor [invoice]="i" (changed)="changed()" />}
      @else {
        @if (i.status !== 'draft') {
          <section class="rc-card rc-row pay" [attr.aria-label]="'staff.pay.title' | t">
            <p>@if (owed()) {{{ 'staff.pay.open' | t }}} @else if (tooMuch()) {{{ 'staff.refund.owed' | t }}} @else {{{ 'staff.pay.settled' | t }}}
              @if (owed() || tooMuch()) {&ngsp;<strong>{{ (tooMuch() ? i.due.slice(1) : i.due) | money }}</strong>}</p>
            @if (owed() && !clinic.readOnly() && collects(i)) {<button type="button" class="rc-btn rc-btn-primary" (click)="payment().open()">{{ 'staff.pay.take' | t }}</button>}
            @if (tooMuch() && !clinic.readOnly() && clinic.can('billing.refund')) {<button type="button" class="rc-btn rc-btn-primary" (click)="corrections().openRefund()">{{ 'staff.refund.title' | t }}</button>}
            <a class="rc-btn" [routerLink]="['/billing', i.id, 'print']">{{ 'staff.bill.print' | t }}</a>
            @if (i.status !== 'credited' && !clinic.readOnly() && clinic.can('billing.refund')) {<button type="button" class="rc-btn" (click)="corrections().openCredit()">{{ 'staff.credit.title' | t }}</button>}
          </section>
          @if (owed() && !branch.id()) {<rc-alert>{{ 'staff.bill.noBranch' | t }}</rc-alert>}
        }
        <section class="rc-card"><rc-invoice-sheet [invoice]="i" /></section>
        @if (i.payments.length) {
          <section class="rc-card rc-stack" aria-labelledby="i-pay"><h2 id="i-pay">{{ 'staff.pay.payments' | t }}</h2>
            <ul>@for (p of i.payments; track p.id) {
              <li><span><a [routerLink]="['/billing/receipt', p.id]">{{ p.number }}</a>&ngsp;{{ p.method }}@if (p.reference) { ({{ p.reference }})}<br /><span class="rc-muted">{{ p.day | day }}, {{ p.by }}</span></span><strong>{{ p.amount | money }}</strong>
                @if (left(p.left) && !clinic.readOnly() && clinic.can('billing.refund')) {<button type="button" class="rc-btn rc-btn-quiet" [attr.aria-label]="('staff.refund.correct' | t) + ': ' + p.number" (click)="corrections().openRefund(p)">{{ 'staff.refund.correct' | t }}</button>}</li>
            }
            @for (r of i.refunds; track r.id) {<li><span>{{ r.number }}&ngsp;{{ (r.kind === 'refund' ? 'staff.refund.given' : 'staff.refund.corrected') | t }}, {{ r.method }}: {{ r.reason }}<br /><span class="rc-muted">{{ r.day | day }}, {{ r.by }}</span></span><strong>−{{ r.amount | money }}</strong></li>}</ul></section>
        }
        @if (i.discountBy) {<p class="rc-muted">{{ 'staff.bill.allowedBy' | t: { name: i.discountBy, reason: i.discountReason ?? '' } }}</p>}
      }
      <rc-payment-dialog [patientId]="i.patient?.id ?? null" [invoices]="[i]" (paid)="paid()" />
      <rc-correction-dialogs [invoice]="i" (changed)="changed()" />
    }
  `,
  styles: `
    .rc-page-head { margin: 0; } h2 { font-size: var(--rc-text-lg); }
    .patient { display: inline-flex; align-items: center; min-block-size: var(--rc-target); margin-inline-end: var(--rc-space-2); font-weight: 600; }
    .pay p { flex: 1 1 12rem; font-size: var(--rc-text-md); } .pay strong { font-size: var(--rc-text-xl); }
    ul { margin: 0; padding: 0; list-style: none; } li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-2) var(--rc-space-4); padding-block: var(--rc-space-2); } li + li { border-block-start: 1px solid var(--rc-border); }
    li > span { flex: 1 1 14rem; min-inline-size: 0; overflow-wrap: anywhere; } li a { display: inline-block; padding-block: var(--rc-space-2); font-weight: 600; }
  `,
})
export default class InvoicePage {
  readonly id = input.required<string>();
  private readonly api = inject(BillingApi);
  private readonly notices = injectSaved();
  protected readonly clinic = inject(ClinicStore);
  protected readonly branch = inject(BranchStore);
  protected readonly status = INVOICE_STATUS;
  protected readonly payment = viewChild.required(PaymentDialog);
  protected readonly corrections = viewChild.required(CorrectionDialogs);
  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.invoice(params) });
  private readonly due = computed(() => (this.data.hasValue() ? toMinor(this.data.value().due) : 0));
  protected readonly owed = computed(() => this.due() > 0);
  protected readonly tooMuch = computed(() => this.due() < 0);
  protected readonly writes = computed(() => this.clinic.can('billing.create') && !this.clinic.readOnly());
  /** The pharmacy takes the money for its own invoices. */
  protected collects = (i: Invoice) => this.clinic.can('billing.collect') || (i.kind === 'pharmacy' && this.clinic.sells());
  protected left = (amount: string) => toMinor(amount) > 0;

  constructor() {
    onLiveChange(computed(() => (this.data.hasValue() ? this.data.value().branchId : undefined)), ['billing.changed'], () => this.data.reload());
  }
  protected changed = () => void this.data.reload();
  protected paid(): void {
    this.notices.saved();
    this.changed();
  }
}
