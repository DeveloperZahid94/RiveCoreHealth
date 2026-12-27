import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EmptyState, Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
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
  imports: [BranchPicker, EmptyState, Icon, InvoiceTable, LoadState, RouterLink, TranslatePipe, VisitsToBill],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.bill.work' | t }}</h1>
      <div class="rc-row"><rc-branch-picker />@if (clinic.can('billing.create')) {<a class="rc-btn rc-btn-primary" routerLink="/billing/new"><rc-icon name="plus" />{{ 'staff.bill.new' | t }}</a>}</div></div>
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      @let d = data.value();
      @if (d.toBill.length) {<section class="rc-card rc-stack" aria-labelledby="b-visits"><h2 id="b-visits">{{ 'staff.bill.toBill' | t }}</h2><rc-visits-to-bill [visits]="d.toBill" /></section>}
      @if (d.drafts.rows.length) {<section class="rc-stack" aria-labelledby="b-drafts"><h2 id="b-drafts">{{ 'staff.bill.drafts' | t }}</h2><rc-invoice-table [invoices]="d.drafts.rows" empty="" /></section>}
      @if (!d.toBill.length && !d.drafts.rows.length) {<rc-empty-state icon="check" [heading]="'staff.bill.nothing' | t" [text]="'staff.bill.nothingText' | t" />}
    }
  `,
  styles: `.rc-page-head { margin: 0; } h2 { font-size: var(--rc-text-lg); }`,
})
export default class BillingWorkPage {
  private readonly api = inject(BillingApi);
  protected readonly branch = inject(BranchStore);
  protected readonly clinic = inject(ClinicStore);
  protected readonly data = resource({
    params: () => this.branch.id(),
    loader: async ({ params }) => {
      const [{ toBill }, drafts] = await Promise.all([this.api.today(params), this.api.find({ branchId: params, view: 'draft', text: null })]);
      return { toBill, drafts };
    },
  });
  constructor() {
    onLiveChange(this.branch.id, ['billing.changed', 'visit.changed'], () => this.data.reload());
  }
}
