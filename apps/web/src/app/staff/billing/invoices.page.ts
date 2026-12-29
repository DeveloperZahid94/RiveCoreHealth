import { ChangeDetectionStrategy, Component, inject, linkedSignal, resource, signal } from '@angular/core';
import type { InvoiceLine } from '@rivecore/contracts';
import { Field, InputDirective, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { injectSaved } from '../forms';
import { onLiveChange } from '../live';
import { InvoiceTable } from './invoice-table';

/** Every issued invoice of the branch, or those that are not settled. */
@Component({
  selector: 'rc-invoices-page',
  imports: [BranchPicker, Field, InputDirective, InvoiceTable, LoadState, TranslatePipe],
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
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      <rc-invoice-table [invoices]="rows()" [empty]="(text() ? 'staff.bill.notFound' : view() === 'unpaid' ? 'staff.bill.allPaid' : 'staff.bill.none') | t" />
      @if (more()) {<div><button type="button" class="rc-btn" [disabled]="busy()" (click)="next()">{{ 'staff.bill.more' | t }}</button></div>}
    }
  `,
  styles: `.rc-page-head { margin: 0; } .views { align-self: end; justify-self: start; }`,
})
export default class InvoicesPage {
  private readonly api = inject(BillingApi);
  private readonly notices = injectSaved();
  protected readonly branch = inject(BranchStore);
  protected readonly view = signal<'unpaid' | 'all'>('unpaid');
  protected readonly text = signal('');
  protected readonly data = resource({
    params: () => { const branchId = this.branch.id(); return branchId ? { branchId, view: this.view(), text: this.text() || null } : undefined; },
    loader: ({ params }) => this.api.find(params),
  });
  protected readonly rows = linkedSignal<InvoiceLine[]>(() => (this.data.hasValue() ? this.data.value().rows : []));
  protected readonly more = linkedSignal(() => this.data.hasValue() && this.data.value().more);
  protected readonly busy = signal(false);
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    onLiveChange(this.branch.id, ['billing.changed'], () => this.data.reload());
  }
  protected type(text: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.text.set(text.trim()), 250);
  }
  protected async next(): Promise<void> {
    const branchId = this.branch.id();
    if (!branchId) return;
    this.busy.set(true);
    try {
      const page = await this.api.find({ branchId, view: this.view(), text: this.text() || null, before: this.rows().at(-1)?.id ?? null });
      this.rows.update((all) => [...all, ...page.rows]);
      this.more.set(page.more);
    } catch (e) {
      this.notices.failed(e);
    } finally {
      this.busy.set(false);
    }
  }
}
