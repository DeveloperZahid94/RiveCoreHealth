import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Field, InputDirective, LoadState, Pager } from '@rivecore/ui';
import { serverPages, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { onLiveChange } from '../live';
import { InvoiceTable } from './invoice-table';

/** Every issued invoice of the branch, or those that are not settled. */
@Component({
  selector: 'rc-invoices-page',
  imports: [BranchPicker, Field, InputDirective, InvoiceTable, LoadState, Pager, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.bill.invoices' | t }}</h1><rc-branch-picker /></div>
    <div class="rc-fields">
      <rc-field [label]="'staff.bill.search' | t"><input #box rcInput type="search" maxlength="80" autocomplete="off" spellcheck="false" (input)="type(box.value)" /></rc-field>
      <div role="group" class="rc-segment views" [attr.aria-label]="'staff.bill.show' | t">
        <button type="button" class="rc-btn" [attr.aria-pressed]="view() === 'unpaid'" (click)="view.set('unpaid')">{{ 'staff.bill.unpaid' | t }}</button>
        <button type="button" class="rc-btn" [attr.aria-pressed]="view() === 'all'" (click)="view.set('all')">{{ 'staff.bill.all' | t }}</button>
      </div>
    </div>
    <rc-load-state [of]="list.data" />
    @if (list.data.hasValue()) {
      <rc-invoice-table [invoices]="list.rows()" [empty]="(text() ? 'staff.bill.notFound' : view() === 'unpaid' ? 'staff.bill.allPaid' : 'staff.bill.none') | t" />
      <rc-pager [of]="list" />
    }
  `,
  styles: `.rc-page-head { margin: 0; } .views { align-self: end; justify-self: start; }`,
})
export default class InvoicesPage {
  private readonly api = inject(BillingApi);
  protected readonly branch = inject(BranchStore);
  protected readonly view = signal<'unpaid' | 'all'>('unpaid');
  protected readonly text = signal('');
  protected readonly list = serverPages({
    params: () => { const branchId = this.branch.id(); return branchId ? { branchId, view: this.view(), text: this.text() || null } : undefined; },
    load: (p, at) => this.api.find({ ...p, before: at.cursor }),
  });
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    onLiveChange(this.branch.id, ['billing.changed'], () => this.list.data.reload());
  }
  protected type(text: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.text.set(text.trim()), 250);
  }
}
