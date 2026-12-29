import { ChangeDetectionStrategy, Component, inject, linkedSignal, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { STOCK_DOCUMENT_KINDS, type StockDocumentKind } from '@rivecore/contracts';
import { Field, Icon, InputDirective, LoadState, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { injectSaved } from '../forms';
import { onLiveChange } from '../live';
import { MoneyPipe } from '../money';
import { StockApi } from '../stock-api';
import { DOCUMENT_LABEL, REASON_LABEL } from './stock-text';

/** Deliveries, transfers, corrections, returns. Transfers that wait for this branch come first. */
@Component({
  selector: 'rc-stock-documents-page',
  imports: [BranchPicker, DayPipe, Field, Icon, InputDirective, LoadState, MoneyPipe, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.stockDoc.title' | t }}</h1><rc-branch-picker /></div>
    <div class="rc-fields"><rc-field [label]="'staff.stock.show' | t"><select #s rcInput (change)="kind.set($any(s.value))"><option value="">{{ 'staff.stock.all' | t }}</option>@for (k of kinds; track k) {<option [value]="k">{{ label[k] | t }}</option>}</select></rc-field></div>
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.stockDoc.title' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.stock.when' | t }}</th><th scope="col">{{ 'staff.stock.what' | t }}</th><th scope="col">{{ 'staff.stockDoc.details' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stockDoc.items' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stock.cost' | t }}</th><th scope="col">{{ 'staff.stock.by' | t }}</th></tr></thead>
        <tbody>@for (d of rows(); track d.id) {
          <tr><td class="rc-date">{{ d.day | day }}, {{ d.time }}</td>
            <th scope="row"><a [routerLink]="['/inventory/documents', d.id]">{{ label[d.kind] | t }}</a>@if (d.waiting) {<br /><span class="rc-badge rc-badge-warning"><rc-icon name="clock" />{{ (d.canReceive ? 'staff.stockDoc.toReceive' : 'staff.stockDoc.onTheWay') | t }}</span>}</th>
            <td>@if (d.reason) {{{ reason[d.reason] | t }}} @else if (d.kind === 'transfer') {{{ d.branch }}, {{ d.location }} → {{ d.toBranch }}, {{ d.toLocation }}} @else {{{ d.supplier }} {{ d.reference }}}@if (d.note) {<br /><span class="rc-muted">{{ d.note }}</span>}</td>
            <td class="rc-num">{{ d.items }}</td><td class="rc-num">@if (d.cost) {{{ d.cost | money }}}</td><td>{{ d.by }}</td></tr>
        } @empty {<tr><td colspan="6">{{ 'staff.stockDoc.none' | t }}</td></tr>}</tbody></table></div>
      @if (more()) {<div><button type="button" class="rc-btn" [disabled]="busy()" (click)="next()">{{ 'staff.stock.older' | t }}</button></div>}
    }
  `,
  styles: `.rc-page-head { margin: 0; } th a { display: inline-flex; align-items: center; min-block-size: var(--rc-target); }`,
})
export default class StockDocumentsPage {
  private readonly api = inject(StockApi);
  private readonly notices = injectSaved();
  protected readonly branch = inject(BranchStore);
  protected readonly kinds = STOCK_DOCUMENT_KINDS;
  protected readonly label = DOCUMENT_LABEL;
  protected readonly reason = REASON_LABEL;
  protected readonly kind = signal<StockDocumentKind | ''>('');
  protected readonly data = resource({ params: () => { const branch = this.branch.id(); return branch ? { branch, kind: this.kind() } : undefined; }, loader: ({ params }) => this.api.documents(params.branch, params.kind) });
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
      const page = await this.api.documents(branch, this.kind(), this.rows().at(-1)?.id);
      this.rows.update((all) => [...all, ...page.rows]);
      this.more.set(page.more);
    } catch (e) {
      this.notices.failed(e);
    } finally {
      this.busy.set(false);
    }
  }
}
