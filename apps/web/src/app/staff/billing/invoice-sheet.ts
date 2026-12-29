import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Invoice } from '@rivecore/contracts';
import { toMinor } from '@rivecore/domain';
import { TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { MoneyPipe } from '../money';

/** Lines, totals and credit notes: the same on the page and on paper. */
@Component({
  selector: 'rc-invoice-sheet',
  imports: [DayPipe, MoneyPipe, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @let i = invoice();
    <div class="scroll" tabindex="0" role="region" [attr.aria-label]="'staff.bill.lines' | t"><table class="rc-table">
      <thead><tr><th scope="col">{{ 'staff.bill.what' | t }}</th><th scope="col" class="rc-num">{{ 'staff.bill.quantity' | t }}</th><th scope="col" class="rc-num">{{ 'staff.bill.price' | t }}</th>
        @if (discounted()) {<th scope="col" class="rc-num">{{ 'staff.bill.discount' | t }}</th>}@if (i.taxes.length) {<th scope="col" class="rc-num">{{ 'staff.bill.tax' | t }}</th>}<th scope="col" class="rc-num">{{ 'staff.bill.total' | t }}</th></tr></thead>
      <tbody>@for (l of i.items; track l.id) {
        <tr><th scope="row">{{ l.name }}</th><td class="rc-num">{{ l.quantity }}</td><td class="rc-num">{{ l.unitPrice ? (l.unitPrice | money) : '–' }}</td>
          @if (discounted()) {<td class="rc-num">{{ l.discountAmount | money }}</td>}@if (i.taxes.length) {<td class="rc-num">{{ l.taxName ? l.taxRate + '%' : '–' }}</td>}<td class="rc-num">{{ l.total | money }}</td></tr>
      }</tbody></table></div>
    <dl>
      @if (i.taxes.length) {<dt>{{ 'staff.bill.net' | t }}</dt><dd>{{ i.net | money }}</dd>}
      @for (t of i.taxes; track $index) {<dt>{{ t.name }} {{ t.rate }}%</dt><dd>{{ t.amount | money }}</dd>}
      <dt class="total">{{ 'staff.bill.total' | t }}</dt><dd class="total">{{ i.total | money }}</dd>
      @if (has(i.credited)) {<dt>{{ 'staff.credit.credited' | t }}</dt><dd>−{{ i.credited | money }}</dd>}
      @if (i.status !== 'draft') {<dt>{{ 'staff.bill.paid' | t }}</dt><dd>{{ i.paid | money }}</dd><dt class="total">{{ 'staff.bill.due' | t }}</dt><dd class="total">{{ i.due | money }}</dd>}
    </dl>
    @if (i.creditNotes.length) {
      <div><h2>{{ 'staff.credit.notes' | t }}</h2>
        @for (c of i.creditNotes; track c.id) {<p><strong>{{ c.number }}</strong>, {{ c.day | day }}: {{ c.reason }}. @for (x of c.items; track $index; let last = $last) {{{ x.name }} {{ x.total | money }}{{ last ? '' : ', ' }}}@if (has(c.tax)) { ({{ 'staff.credit.withTax' | t: { tax: (c.tax | money) } }})}</p>}</div>
    }
    @if (i.note) {<p class="note">{{ i.note }}</p>}
  `,
  styles: `
    .scroll { overflow-x: auto; } h2 { font-size: var(--rc-text-md); }
    dl { display: grid; grid-template-columns: auto auto; justify-content: end; gap: var(--rc-space-1) var(--rc-space-8); margin: 0; padding-inline-end: var(--rc-space-4); font-variant-numeric: tabular-nums; } dd { margin: 0; text-align: end; }
    .total { font-weight: 600; font-size: var(--rc-text-md); } .note { overflow-wrap: anywhere; }
    @media print { .scroll { overflow: visible; } tr, dl { break-inside: avoid; } }
  `,
})
export class InvoiceSheet {
  readonly invoice = input.required<Invoice>();
  protected readonly discounted = computed(() => this.has(this.invoice().discount));
  protected has = (amount: string) => toMinor(amount) !== 0;
}
