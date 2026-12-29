import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Alert, Icon, LoadState, TableCards } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { MoneyPipe } from '../money';
import { StockApi } from '../stock-api';
import { DOCUMENT_LABEL, REASON_LABEL } from './stock-text';

/** One delivery, transfer, correction or return. It cannot be changed; a mistake is corrected with a new one (I-1). */
@Component({
  selector: 'rc-stock-document-page',
  imports: [Alert, DayPipe, Icon, LoadState, MoneyPipe, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-row screen"><a class="rc-btn" routerLink="/inventory/documents"><rc-icon name="back" />{{ 'staff.stockDoc.title' | t }}</a><button type="button" class="rc-btn" (click)="print()">{{ 'staff.frame.print' | t }}</button></div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      <h1 class="rc-page-title">{{ label[d.kind] | t }}@if (d.reason) {: {{ reason[d.reason] | t }}}</h1>
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      @if (d.waiting) {
        <rc-alert kind="info">{{ (d.canReceive ? 'staff.stockDoc.checkText' : 'staff.stockDoc.waitText') | t }}</rc-alert>
        @if (d.canReceive && store.movesStock()) {<div class="screen"><button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()" (click)="receive()">{{ 'staff.stockDoc.receive' | t }}</button></div>}
      }
      <dl class="rc-card rc-facts">
        <div><dt>{{ 'staff.stock.when' | t }}</dt><dd>{{ d.day | day }}, {{ d.time }}</dd></div><div><dt>{{ 'staff.stock.by' | t }}</dt><dd>{{ d.by }}</dd></div>
        <div><dt>{{ (d.toLocation ? 'staff.change.from' : 'staff.stock.place') | t }}</dt><dd>{{ d.branch }}, {{ d.location }}</dd></div>
        @if (d.toLocation) {<div><dt>{{ 'staff.change.to' | t }}</dt><dd>{{ d.toBranch }}, {{ d.toLocation }}</dd></div>}
        @if (d.receivedBy && d.toBranch !== d.branch) {<div><dt>{{ 'staff.stockDoc.receivedBy' | t }}</dt><dd>{{ d.receivedBy }}</dd></div>}
        @if (d.supplier) {<div><dt>{{ 'staff.supplier.one' | t }}</dt><dd>{{ d.supplier }}</dd></div>}
        @if (d.reference) {<div><dt>{{ 'staff.receive.reference' | t }}</dt><dd>{{ d.reference }}</dd></div>}
        @if (d.orderId) {<div><dt>{{ 'staff.order.one' | t }}</dt><dd><a [routerLink]="['/inventory/orders', d.orderId]">{{ d.order }}</a></dd></div>}
        @if (d.cost) {<div><dt>{{ 'staff.stock.cost' | t }}</dt><dd>{{ d.cost | money }}</dd></div>}
        @if (d.note) {<div><dt>{{ 'staff.change.note' | t }}</dt><dd>{{ d.note }}</dd></div>}
      </dl>
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.stockDoc.items' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.stock.item' | t }}</th><th scope="col">{{ 'staff.stock.batch' | t }}</th><th scope="col">{{ 'staff.stock.expires' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stock.quantity' | t }}</th></tr></thead>
        <tbody>@for (l of d.lines; track l.id) {<tr><th scope="row"><a [routerLink]="['/inventory/stock', l.itemId]">{{ l.name }}</a></th><td>{{ l.batch }}</td><td class="rc-date">@if (l.expiresOn) {{{ l.expiresOn | day }}}</td><td class="rc-num">{{ d.kind === 'adjustment' ? l.quantity.replace('-', '−') : l.quantity.replace('-', '') }} {{ l.unit }}</td></tr>}</tbody></table></div>
    }
  `,
  styles: `th a { display: inline-flex; align-items: center; min-block-size: var(--rc-target); } @media print { .screen { display: none; } }`,
})
export default class StockDocumentPage {
  readonly id = input.required<string>();
  private readonly api = inject(StockApi);
  private readonly notices = injectSaved();
  protected readonly store = inject(ClinicStore);
  protected readonly label = DOCUMENT_LABEL;
  protected readonly reason = REASON_LABEL;
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.document(params) });
  protected print = () => window.print();
  protected async receive(): Promise<void> {
    if ((await this.state.submit(() => this.api.arrived(this.id()))) === undefined) return;
    this.notices.saved();
    this.data.reload();
  }
}
