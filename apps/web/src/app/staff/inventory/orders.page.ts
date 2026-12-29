import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, LoadState, Pager, TableCards } from '@rivecore/ui';
import { serverPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { onLiveChange } from '../live';
import { MoneyPipe } from '../money';
import { StockApi } from '../stock-api';
import { ORDER_STATUS } from './stock-text';

/** What was ordered from suppliers (IN-10). */
@Component({
  selector: 'rc-orders-page',
  imports: [BranchPicker, DayPipe, Icon, LoadState, MoneyPipe, Pager, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.order.title' | t }}</h1>
      <div class="rc-row"><rc-branch-picker />@if (store.movesStock()) {<a class="rc-btn rc-btn-primary" routerLink="/inventory/orders/new"><rc-icon name="plus" />{{ 'staff.order.new' | t }}</a>}</div></div>
    <div role="group" class="rc-segment" [attr.aria-label]="'staff.stock.show' | t">
      <button type="button" class="rc-btn" [attr.aria-pressed]="open()" (click)="open.set(true)">{{ 'staff.order.open' | t }}</button>
      <button type="button" class="rc-btn" [attr.aria-pressed]="!open()" (click)="open.set(false)">{{ 'staff.stock.all' | t }}</button>
    </div>
    @if (branch.id()) {<rc-load-state [of]="list.data" />}
    @if (list.data.hasValue()) {
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.order.title' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.order.number' | t }}</th><th scope="col">{{ 'staff.supplier.one' | t }}</th><th scope="col">{{ 'staff.order.day' | t }}</th><th scope="col">{{ 'staff.order.expected' | t }}</th><th scope="col">{{ 'staff.order.status' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stock.cost' | t }}</th></tr></thead>
        <tbody>@for (o of list.rows(); track o.id) {
          <tr><th scope="row"><a [routerLink]="['/inventory/orders', o.id]">{{ o.number ?? ('staff.order.draft' | t) }}</a></th><td>{{ o.supplier }}</td><td class="rc-date">{{ o.day | day }}</td><td>@if (o.expectedOn) {{{ o.expectedOn | day }}}</td>
            <td><span class="rc-badge" [class]="status[o.status].badge">{{ status[o.status].label | t }}</span></td><td class="rc-num">{{ o.cost | money }}</td></tr>
        } @empty {<tr><td colspan="6">{{ (open() ? 'staff.order.noneOpen' : 'staff.order.none') | t }}</td></tr>}</tbody></table></div>
      <rc-pager [of]="list" />
    }
  `,
  styles: `.rc-page-head { margin: 0; } th a { display: inline-flex; align-items: center; min-block-size: var(--rc-target); }`,
})
export default class OrdersPage {
  private readonly api = inject(StockApi);
  protected readonly branch = inject(BranchStore);
  protected readonly store = inject(ClinicStore);
  protected readonly status = ORDER_STATUS;
  protected readonly open = signal(true);
  protected readonly list = serverPages({ params: () => { const branch = this.branch.id(); return branch ? { branch, open: this.open() } : undefined; }, load: (p, at) => this.api.orders(p.branch, p.open, at.cursor) });

  constructor() {
    onLiveChange(this.branch.id, ['stock.changed'], () => this.list.data.reload());
  }
}
