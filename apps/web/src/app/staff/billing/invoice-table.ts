import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { InvoiceLine } from '@rivecore/contracts';
import { Icon, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { MoneyPipe } from '../money';
import { INVOICE_STATUS } from './billing-text';

/** A list of invoices. */
@Component({
  selector: 'rc-invoice-table',
  imports: [DayPipe, Icon, MoneyPipe, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.bill.invoices' | t"><table class="rc-table">
      <thead><tr><th scope="col">{{ 'staff.bill.number' | t }}</th>@if (withPatient()) {<th scope="col">{{ 'staff.bill.patient' | t }}</th>}<th scope="col">{{ 'staff.bill.day' | t }}</th>@if (!withPatient()) {<th scope="col">{{ 'staff.branch' | t }}</th>}
        <th scope="col">{{ 'staff.field.status' | t }}</th><th scope="col" class="rc-num">{{ 'staff.bill.total' | t }}</th><th scope="col" class="rc-num">{{ 'staff.bill.due' | t }}</th></tr></thead>
      <tbody>
        @for (i of invoices(); track i.id) {
          @let s = status[i.status];
          <tr><th scope="row">@if (i.mine) {<a [routerLink]="['/billing', i.id]">{{ i.number ?? ('staff.bill.draft' | t) }}</a>} @else {{{ i.number ?? ('staff.bill.draft' | t) }}}</th>
            @if (withPatient()) {<td>@if (i.patient; as p) {{{ p.fullName }}&ngsp;<span class="rc-muted">{{ p.mrn }}</span>} @else {{{ 'staff.bill.counter' | t }}}</td>}<td class="rc-date">{{ i.day | day }}</td>@if (!withPatient()) {<td>{{ i.branch }}</td>}
            <td><span class="rc-badge" [class]="s.badge"><rc-icon [name]="s.icon" />{{ s.label | t }}</span></td><td class="rc-num">{{ i.total | money }}</td><td class="rc-num">{{ i.due | money }}</td></tr>
        } @empty {<tr><td [attr.colspan]="6">{{ empty() }}</td></tr>}
      </tbody></table></div>
  `,
  styles: `th a { display: inline-flex; align-items: center; min-block-size: var(--rc-target); min-inline-size: var(--rc-target); }`,
})
export class InvoiceTable {
  readonly invoices = input.required<InvoiceLine[]>();
  readonly empty = input.required<string>();
  readonly withPatient = input(true);
  protected readonly status = INVOICE_STATUS;
}
