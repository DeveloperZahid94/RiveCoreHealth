import { ChangeDetectionStrategy, Component, computed, inject, resource, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { toMinor } from '@rivecore/domain';
import { Alert, Icon, LoadState, Pager } from '@rivecore/ui';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BillingApi } from '../billing-api';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { onLiveChange } from '../live';
import { MoneyPipe } from '../money';
import { PatientStore } from '../patients/patient.store';
import { InvoiceTable } from './invoice-table';
import { PaymentDialog } from './payment-dialog';
import { VisitsToBill } from './visits-to-bill';

/** One patient's money: what is open, paid in one go, and what came before (BL-4, BL-6). */
@Component({
  selector: 'rc-patient-billing',
  imports: [Alert, BranchPicker, DayPipe, Icon, InvoiceTable, LoadState, MoneyPipe, Pager, PaymentDialog, RouterLink, TranslatePipe, VisitsToBill],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (store.patient(); as p) {
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @let d = data.value();
        <div class="rc-card rc-row"><p>{{ (credit() ? 'staff.refund.owed' : 'staff.pay.open') | t }} <strong>{{ (credit() ? d.balance.slice(1) : d.balance) | money }}</strong></p>
          @if (writes()) {
            <rc-branch-picker />
            @if (open().length && clinic.can('billing.collect')) {<button type="button" class="rc-btn rc-btn-primary" (click)="payment()?.open()">{{ 'staff.pay.take' | t }}</button>}
            @if (clinic.can('billing.create')) {<button type="button" class="rc-btn" [disabled]="state.busy()" (click)="create(p.id)"><rc-icon name="plus" />{{ 'staff.bill.new' | t }}</button>}
          }</div>
        @if (d.toBill.length) {<section class="rc-card rc-stack" aria-labelledby="p-visits"><h2 id="p-visits">{{ 'staff.bill.toBill' | t }}</h2><rc-visits-to-bill [visits]="d.toBill" [withPatient]="false" /></section>}
        <section class="rc-stack" aria-labelledby="p-invoices"><h2 id="p-invoices">{{ 'staff.bill.invoices' | t }}</h2><rc-invoice-table [invoices]="invoices.rows()" [withPatient]="false" [empty]="'staff.bill.none' | t" /><rc-pager [of]="invoices" /></section>
        @if (d.payments.length) {
          <section class="rc-card rc-stack" aria-labelledby="p-payments"><h2 id="p-payments">{{ 'staff.pay.payments' | t }}</h2>
            <ul>@for (x of payments.rows(); track x.id) {<li><a [routerLink]="['/billing/receipt', x.id]">{{ x.number }}</a><span class="rc-muted">{{ x.day | day }}, {{ x.method }}</span><strong>{{ x.amount | money }}</strong>@if (some(x.givenBack)) {<span class="rc-muted">{{ 'staff.collect.givenBack' | t }} {{ x.givenBack | money }}</span>}</li>}</ul><rc-pager [of]="payments" /></section>
        }
        <rc-payment-dialog [patientId]="p.id" [invoices]="open()" (paid)="paid($event)" />
      }
    }
  `,
  styles: `
    h2 { font-size: var(--rc-text-lg); } .rc-row p { flex: 1 1 12rem; } .rc-row strong { font-size: var(--rc-text-xl); }
    ul { margin: 0; padding: 0; list-style: none; } li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-2) var(--rc-space-4); min-block-size: var(--rc-target); } li + li { border-block-start: 1px solid var(--rc-border); }
    li a { display: inline-block; padding-block: var(--rc-space-3); font-weight: 600; }
  `,
})
export default class PatientBillingPage {
  private readonly api = inject(BillingApi);
  private readonly router = inject(Router);
  protected readonly store = inject(PatientStore);
  protected readonly clinic = inject(ClinicStore);
  protected readonly branch = inject(BranchStore);
  protected readonly payment = viewChild(PaymentDialog);
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly data = resource({ params: () => this.store.patient()?.id, loader: ({ params }) => this.api.ofPatient(params) });
  protected readonly invoices = listPages(() => (this.data.hasValue() ? this.data.value().invoices : []));
  protected readonly payments = listPages(() => (this.data.hasValue() ? this.data.value().payments : []));
  protected readonly credit = computed(() => this.data.hasValue() && this.data.value().balance.startsWith('-'));
  /** The oldest first: it is paid first. */
  protected readonly open = computed(() => (this.data.hasValue() ? this.data.value().invoices : []).filter((i) => toMinor(i.due) > 0).reverse());
  protected readonly writes = computed(() => !this.store.patient()?.mergedInto && !this.clinic.readOnly());
  protected some = (amount: string) => toMinor(amount) > 0;
  private readonly key = crypto.randomUUID();

  constructor() {
    onLiveChange(this.branch.id, ['billing.changed', 'visit.changed'], () => this.data.reload());
  }
  protected async create(patient: string): Promise<void> {
    const branch = this.branch.id();
    if (branch) await this.state.submit(() => this.api.openNew(this.key, patient, branch));
  }
  /** The receipt is what comes next. */
  protected paid(id: string): void {
    this.store.data.reload();
    void this.router.navigate(['/billing/receipt', id]);
  }
}
