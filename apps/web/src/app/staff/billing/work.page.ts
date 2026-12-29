import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EmptyState, Icon, LoadState, Pager } from '@rivecore/ui';
import { serverPages, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { onLiveChange } from '../live';
import { InvoiceTable } from './invoice-table';
import { VisitsToBill } from './visits-to-bill';

/** What waits at the till: finished visits, and drafts that are not issued. */
@Component({
  selector: 'rc-billing-work-page',
  imports: [BranchPicker, EmptyState, Icon, InvoiceTable, LoadState, Pager, RouterLink, TranslatePipe, VisitsToBill],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.bill.work' | t }}</h1>
      <div class="rc-row"><rc-branch-picker />@if (clinic.can('billing.create')) {<a class="rc-btn rc-btn-primary" routerLink="/billing/new"><rc-icon name="plus" />{{ 'staff.bill.new' | t }}</a>}</div></div>
    @if (branch.id()) {<rc-load-state [of]="data" />@if (data.hasValue()) {<rc-load-state [of]="drafts.data" />}}
    @if (data.hasValue() && drafts.data.hasValue()) {
      @let d = data.value();
      @if (d.toBill.length) {<section class="rc-card rc-stack" aria-labelledby="b-visits"><h2 id="b-visits">{{ 'staff.bill.toBill' | t }}</h2><rc-visits-to-bill [visits]="d.toBill" /></section>}
      @if (drafts.rows().length) {<section class="rc-stack" aria-labelledby="b-drafts"><h2 id="b-drafts">{{ 'staff.bill.drafts' | t }}</h2><rc-invoice-table [invoices]="drafts.rows()" empty="" /><rc-pager [of]="drafts" /></section>}
      @if (!d.toBill.length && !drafts.rows().length) {<rc-empty-state icon="check" [heading]="'staff.bill.nothing' | t" [text]="'staff.bill.nothingText' | t" />}
    }
  `,
  styles: `.rc-page-head { margin: 0; } h2 { font-size: var(--rc-text-lg); }`,
})
export default class BillingWorkPage {
  private readonly api = inject(BillingApi);
  protected readonly branch = inject(BranchStore);
  protected readonly clinic = inject(ClinicStore);
  protected readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.today(params) });
  protected readonly drafts = serverPages({ params: () => this.branch.id(), load: (branchId, at) => this.api.find({ branchId, view: 'draft', text: null, before: at.cursor }) });
  constructor() {
    onLiveChange(this.branch.id, ['billing.changed', 'visit.changed'], () => { this.data.reload(); this.drafts.data.reload(); });
  }
}
