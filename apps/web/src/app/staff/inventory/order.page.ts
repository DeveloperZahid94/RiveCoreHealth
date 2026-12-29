import { ChangeDetectionStrategy, Component, computed, inject, input, resource, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { OrderAction } from '@rivecore/contracts';
import { fromMinor, toMinor } from '@rivecore/domain';
import { Alert, Dialog, Icon, LoadState, TableCards } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { MoneyPipe } from '../money';
import { PrivateImage } from '../private-image';
import { StockApi } from '../stock-api';
import { ORDER_STATUS } from './stock-text';

/** One order, from draft to delivery. Printed, it is what the supplier gets. */
@Component({
  selector: 'rc-order-page',
  imports: [Alert, DayPipe, Dialog, Icon, LoadState, MoneyPipe, PrivateImage, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="screen"><a class="rc-btn" routerLink="/inventory/orders"><rc-icon name="back" />{{ 'staff.order.title' | t }}</a></div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let o = data.value(); @let s = status[o.status];
      <header class="paper">@if (o.head.hasLogo) {<rc-private-image class="logo" path="logo" empty="building" />}<div><strong>{{ o.head.clinic }}</strong><br />{{ o.head.branch }}@if (o.head.address) {<br /><span class="lines">{{ o.head.address }}</span>}@if (o.head.phone) {<br />{{ o.head.phone }}}</div></header>
      <div class="rc-page-head"><h1 class="rc-page-title">{{ o.number ? ('staff.order.numbered' | t: { n: o.number }) : ('staff.order.draft' | t) }}</h1><span class="rc-badge screen" [class]="s.badge">{{ s.label | t }}</span></div>
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      @if (store.movesStock()) {
        <div class="rc-row screen">
          @if (o.status === 'draft') {
            @if (store.can('inventory.adjust')) {<button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" (click)="move('approve')">{{ 'staff.order.approve' | t }}</button>}
            <a class="rc-btn" [routerLink]="['/inventory/orders', o.id, 'edit']">{{ 'staff.edit' | t }}</a><button type="button" class="rc-btn rc-btn-danger" [disabled]="state.busy()" (click)="move('cancel')">{{ 'staff.order.discard' | t }}</button>
          } @else if (coming()) {
            <a class="rc-btn rc-btn-primary" routerLink="/inventory/receive" [queryParams]="{ order: o.id }">{{ 'staff.receive.title' | t }}</a>
            @if (o.status === 'approved') {<button type="button" class="rc-btn" [disabled]="state.busy()" (click)="move('send')">{{ 'staff.order.send' | t }}</button>}
            <button type="button" class="rc-btn" (click)="closing.open()">{{ 'staff.order.close' | t }}</button>
          }
          @if (o.status !== 'draft') {<button type="button" class="rc-btn" (click)="print()">{{ 'staff.frame.print' | t }}</button>}
        </div>
        @if (o.status === 'draft' && !store.can('inventory.adjust')) {<rc-alert kind="info">{{ 'staff.order.needsApproval' | t }}</rc-alert>}
      }
      <dl class="rc-card rc-facts">
        <div><dt>{{ 'staff.supplier.one' | t }}</dt><dd>{{ o.supplier.name }}@if (o.supplier.address) {<br /><span class="lines">{{ o.supplier.address }}</span>}@for (x of [o.supplier.contact, o.supplier.phone, o.supplier.email]; track $index) {@if (x) {<br />{{ x }}}}</dd></div>
        @if (o.day) {<div><dt>{{ 'staff.order.day' | t }}</dt><dd>{{ o.day | day }}</dd></div>}@if (o.expectedOn) {<div><dt>{{ 'staff.order.expected' | t }}</dt><dd>{{ o.expectedOn | day }}</dd></div>}
        <div><dt>{{ 'staff.stock.by' | t }}</dt><dd>{{ o.by }}</dd></div>@if (o.approvedBy) {<div><dt>{{ 'staff.order.approvedBy' | t }}</dt><dd>{{ o.approvedBy }}</dd></div>}@if (o.note) {<div><dt>{{ 'staff.change.note' | t }}</dt><dd>{{ o.note }}</dd></div>}
      </dl>
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.stockDoc.items' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.stock.item' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stock.quantity' | t }}</th><th scope="col" class="rc-num screen">{{ 'staff.order.delivered' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stock.cost' | t }}</th></tr></thead>
        <tbody>@for (l of o.lines; track l.id) {<tr><th scope="row">{{ l.name }}</th><td class="rc-num">{{ l.quantity }} {{ l.unit }}</td><td class="rc-num screen">{{ l.received }}</td><td class="rc-num">@if (l.cost) {{{ l.cost | money }}}</td></tr>}</tbody>
        <tfoot><tr><th scope="row" colspan="2">{{ 'staff.order.total' | t }}</th><td class="screen"></td><td class="rc-num"><strong>{{ total() | money }}</strong></td></tr></tfoot></table></div>
    }
    <rc-dialog #closing [heading]="'staff.order.close' | t">
      <p>{{ 'staff.order.closeText' | t }}</p>
      <button rcDialogActions type="button" class="rc-btn" (click)="closing.close()">{{ 'staff.cancel' | t }}</button><button rcDialogActions type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" (click)="move('close')">{{ 'staff.order.close' | t }}</button>
    </rc-dialog>
  `,
  styles: `.rc-page-head { margin: 0; } .lines { white-space: pre-line; } .paper { display: none; } @media print { .screen { display: none; } .paper { display: flex; gap: var(--rc-space-4); } }`,
})
export default class OrderPage {
  readonly id = input.required<string>();
  private readonly api = inject(StockApi);
  private readonly notices = injectSaved();
  protected readonly store = inject(ClinicStore);
  protected readonly status = ORDER_STATUS;
  protected readonly closing = viewChild.required<Dialog>('closing');
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.order(params) });
  protected readonly coming = computed(() => this.data.hasValue() && ['approved', 'sent', 'partly_received'].includes(this.data.value().status));
  protected readonly total = computed(() => fromMinor((this.data.hasValue() ? this.data.value().lines : []).reduce((all, l) => all + toMinor(l.cost ?? '0'), 0)));
  protected print = () => window.print();
  protected async move(action: OrderAction): Promise<void> {
    const done = await this.state.submit(() => this.api.moveOrder(this.id(), this.data.value()?.version ?? 0, action));
    this.closing().close();
    if (done === undefined) return;
    this.notices.saved();
    this.data.reload();
  }
}
