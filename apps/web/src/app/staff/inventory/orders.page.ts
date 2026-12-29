import { ChangeDetectionStrategy, Component, inject, linkedSignal, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, LoadState, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { onLiveChange } from '../live';
import { MoneyPipe } from '../money';
import { StockApi } from '../stock-api';
import { ORDER_STATUS } from './stock-text';

/** What was ordered from suppliers (IN-10). */
@Component({
  selector: 'rc-orders-page',
  imports: [BranchPicker, DayPipe, Icon, LoadState, MoneyPipe, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.order.title' | t }}</h1>
      <div class="rc-row"><rc-branch-picker />@if (store.movesStock()) {<a class="rc-btn rc-btn-primary" routerLink="/inventory/orders/new"><rc-icon name="plus" />{{ 'staff.order.new' | t }}</a>}</div></div>
    <div role="group" class="rc-segment" [attr.aria-label]="'staff.stock.show' | t">
      <button type="button" class="rc-btn" [attr.aria-pressed]="open()" (click)="open.set(true)">{{ 'staff.order.open' | t }}</button>
      <button type="button" class="rc-btn" [attr.aria-pressed]="!open()" (click)="open.set(false)">{{ 'staff.stock.all' | t }}</button>
    </div>
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.order.title' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.order.number' | t }}</th><th scope="col">{{ 'staff.supplier.one' | t }}</th><th scope="col">{{ 'staff.order.day' | t }}</th><th scope="col">{{ 'staff.order.expected' | t }}</th><th scope="col">{{ 'staff.order.status' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stock.cost' | t }}</th></tr></thead>
        <tbody>@for (o of rows(); track o.id) {
          <tr><th scope="row"><a [routerLink]="['/inventory/orders', o.id]">{{ o.number ?? ('staff.order.draft' | t) }}</a></th><td>{{ o.supplier }}</td><td class="rc-date">{{ o.day | day }}</td><td>@if (o.expectedOn) {{{ o.expectedOn | day }}}</td>
            <td><span class="rc-badge" [class]="status[o.status].badge">{{ status[o.status].label | t }}</span></td><td class="rc-num">{{ o.cost | money }}</td></tr>
        } @empty {<tr><td colspan="6">{{ (open() ? 'staff.order.noneOpen' : 'staff.order.none') | t }}</td></tr>}</tbody></table></div>
      @if (more()) {<div><button type="button" class="rc-btn" [disabled]="busy()" (click)="next()">{{ 'staff.stock.older' | t }}</button></div>}
    }
  `,
  styles: `.rc-page-head { margin: 0; } th a { display: inline-flex; align-items: center; min-block-size: var(--rc-target); }`,
})
export default class OrdersPage {
  private readonly api = inject(StockApi);
  private readonly notices = injectSaved();
  protected readonly branch = inject(BranchStore);
  protected readonly store = inject(ClinicStore);
  protected readonly status = ORDER_STATUS;
  protected readonly open = signal(true);
  protected readonly data = resource({ params: () => { const branch = this.branch.id(); return branch ? { branch, open: this.open() } : undefined; }, loader: ({ params }) => this.api.orders(params.branch, params.open) });
  protected readonly rows = linkedSignal(() => (this.data.hasValue() ? this.data.value().rows : []));
  protected readonly more = linkedSignal(() => this.data.hasValue() && this.data.value().more);
  protected readonly busy = signal(false);

  constructor() {
    onLiveChange(this.branch.id, ['stock.changed'], () => this.data.reload());
  }
  protected async next(): Promise<void> {
    const branch = this.branch.id();
    if (!branch) return;
    this.busy.set(true);
    try {
      const page = await this.api.orders(branch, this.open(), this.rows().at(-1)?.id);
      this.rows.update((all) => [...all, ...page.rows]);
      this.more.set(page.more);
    } catch (e) {
      this.notices.failed(e);
    } finally {
      this.busy.set(false);
    }
  }
}
