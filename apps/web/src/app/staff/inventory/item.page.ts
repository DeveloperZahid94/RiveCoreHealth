import { ChangeDetectionStrategy, Component, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, LoadState, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { injectSaved } from '../forms';
import { onLiveChange } from '../live';
import { MoneyPipe } from '../money';
import { StockApi } from '../stock-api';
import { MOVE_LABEL, REASON_LABEL, UnitCostPipe } from './stock-text';

/** One item: its batches, and everything that ever happened to it (IN-5). */
@Component({
  selector: 'rc-item-page',
  imports: [BranchPicker, DayPipe, Icon, LoadState, MoneyPipe, RouterLink, TableCards, TranslatePipe, UnitCostPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-row"><a class="rc-btn" routerLink="/inventory/stock"><rc-icon name="back" />{{ 'staff.stock.title' | t }}</a><rc-branch-picker /></div>
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      @let i = data.value();
      <h1 class="rc-page-title">{{ i.name }}</h1>
      <dl class="rc-card rc-facts">
        <div><dt>{{ 'staff.stock.usable' | t }}</dt><dd>{{ i.quantity }} {{ i.unit }}</dd></div>
        <div><dt>{{ 'staff.items.reorder' | t }}</dt><dd>{{ i.reorderLevel ?? '–' }}</dd></div>
        <div><dt>{{ 'staff.items.price' | t }}</dt><dd>@if (i.price) {{{ i.price | money }}} @else {–}</dd></div>
        @if (i.controlled) {<div><dt>{{ 'staff.stock.kindOf' | t }}</dt><dd>{{ 'staff.items.controlled' | t }}</dd></div>}
      </dl>
      <section class="rc-stack" aria-labelledby="s-batches"><h2 id="s-batches">{{ 'staff.stock.batches' | t }}</h2>
        <div class="rc-table-wrap" tabindex="0" role="region" aria-labelledby="s-batches"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.stock.batch' | t }}</th><th scope="col">{{ 'staff.stock.expires' | t }}</th><th scope="col">{{ 'staff.stock.place' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stock.onHand' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stock.unitCost' | t }}</th><th scope="col">{{ 'staff.supplier.one' | t }}</th></tr></thead>
          <tbody>@for (b of i.batches; track b.id + b.locationId) {
            <tr><th scope="row">{{ b.number || ('staff.stock.noNumber' | t) }}</th><td class="rc-date">@if (b.expiresOn) {{{ b.expiresOn | day }}}@if (b.state !== 'ok') {<br /><span class="rc-badge" [class]="b.state === 'expired' ? 'rc-badge-danger' : 'rc-badge-warning'"><rc-icon name="alert" />{{ (b.state === 'expired' ? 'staff.stock.expired' : 'staff.stock.expiring') | t }}</span>}</td>
              <td>{{ b.location }}</td><td class="rc-num">{{ b.quantity }}</td><td class="rc-num">{{ b.unitCost | unitCost }}</td><td>{{ b.supplier }}</td></tr>
          } @empty {<tr><td colspan="6">{{ 'staff.stock.noBatches' | t }}</td></tr>}</tbody></table></div></section>
      <section class="rc-stack" aria-labelledby="s-moves"><h2 id="s-moves">{{ 'staff.stock.history' | t }}</h2>
        <div class="rc-table-wrap" tabindex="0" role="region" aria-labelledby="s-moves"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.stock.when' | t }}</th><th scope="col">{{ 'staff.stock.what' | t }}</th><th scope="col">{{ 'staff.stock.batch' | t }}</th><th scope="col">{{ 'staff.stock.place' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stock.quantity' | t }}</th><th scope="col">{{ 'staff.stock.by' | t }}</th></tr></thead>
          <tbody>@for (r of rows(); track r.id) {
            <tr><td class="rc-date">{{ r.day | day }}, {{ r.time }}</td><th scope="row">@if (r.documentId) {<a [routerLink]="['/inventory/documents', r.documentId]">{{ move[r.kind] | t }}</a>} @else {{{ move[r.kind] | t }}}@if (r.reason) {: {{ reason[r.reason] | t }}}</th>
              <td>{{ r.batch }}</td><td>{{ r.location }}</td><td class="rc-num">{{ r.quantity.startsWith('-') ? '−' + r.quantity.slice(1) : '+' + r.quantity }}</td><td>{{ r.by }}</td></tr>
          } @empty {<tr><td colspan="6">{{ 'staff.stock.noMoves' | t }}</td></tr>}</tbody></table></div>
        @if (more()) {<div><button type="button" class="rc-btn" [disabled]="busy()" (click)="next()">{{ 'staff.stock.older' | t }}</button></div>}</section>
    }
  `,
  styles: `h2 { font-size: var(--rc-text-lg); } th a { display: inline-flex; align-items: center; min-block-size: var(--rc-target); }`,
})
export default class ItemPage {
  readonly id = input.required<string>();
  private readonly api = inject(StockApi);
  private readonly notices = injectSaved();
  protected readonly branch = inject(BranchStore);
  protected readonly move = MOVE_LABEL;
  protected readonly reason = REASON_LABEL;
  protected readonly data = resource({ params: () => { const branch = this.branch.id(); return branch ? { branch, id: this.id() } : undefined; }, loader: ({ params }) => this.api.item(params.branch, params.id) });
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
      const page = await this.api.item(branch, this.id(), this.rows().at(-1)?.id);
      this.rows.update((all) => [...all, ...page.rows]);
      this.more.set(page.more);
    } catch (e) {
      this.notices.failed(e);
    } finally {
      this.busy.set(false);
    }
  }
}
