import { ChangeDetectionStrategy, Component, inject, input, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BillingApi } from '../billing-api';
import { ClinicStore } from '../clinic.store';
import { MoneyPipe } from '../money';
import { BillPaper } from './bill-paper';

const KEY = 'rc-receipt-narrow';

/** A receipt, on A4/A5 or on the 80 mm roll of a receipt printer. */
@Component({
  selector: 'rc-receipt-page',
  imports: [BillPaper, DayPipe, Icon, LoadState, MoneyPipe, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let r = data.value();
      <rc-bill-paper [heading]="'staff.pay.receipt' | t: { n: r.number }" [head]="r.head" [narrow]="narrow()">
        <a rcPaperActions class="rc-btn" [routerLink]="r.patientId && store.bills() && store.can('patient.view') ? ['/patients', r.patientId, 'billing'] : ['/pharmacy']"><rc-icon name="back" />{{ 'staff.back' | t }}</a>
        <label rcPaperActions class="rc-check"><input type="checkbox" [checked]="narrow()" (change)="paper($any($event.target).checked)" />{{ 'staff.pay.narrow' | t }}</label>
        <p>{{ r.day | day }}, {{ r.time }}</p>
        <p class="amount">{{ 'staff.pay.amount' | t }}: <strong>{{ r.amount | money }}</strong><br />{{ r.method }}@if (r.reference) { ({{ r.reference }})}</p>
        <ul>@for (i of r.invoices; track i.id) {<li>{{ 'staff.pay.forInvoice' | t: { n: i.number, day: (i.day | day), amount: (i.amount | money) } }}<br />{{ 'staff.bill.total' | t }} {{ i.total | money }}, {{ 'staff.pay.stillOpen' | t }} {{ i.due | money }}</li>}</ul>
        @for (x of r.refunds; track x.number) {<p>{{ 'staff.pay.givenBack' | t: { n: x.number, day: (x.day | day), amount: (x.amount | money) } }}: {{ x.reason }}</p>}
        <p class="rc-muted">{{ 'staff.pay.by' | t: { name: r.by } }}</p>
      </rc-bill-paper>
    }
  `,
  styles: `ul { margin: 0; padding: 0; list-style: none; } .amount strong { font-size: var(--rc-text-lg); }`,
})
export default class ReceiptPage {
  readonly id = input.required<string>();
  private readonly api = inject(BillingApi);
  protected readonly store = inject(ClinicStore);
  /** The printer belongs to the computer. */
  protected readonly narrow = signal(localStorage.getItem(KEY) === '1');
  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.receipt(params) });
  protected paper(narrow: boolean): void {
    localStorage.setItem(KEY, narrow ? '1' : '0');
    this.narrow.set(narrow);
  }
}
