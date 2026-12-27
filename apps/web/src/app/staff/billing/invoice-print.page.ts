import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Alert, Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BillingApi } from '../billing-api';
import { BillPaper } from './bill-paper';
import { InvoiceSheet } from './invoice-sheet';

@Component({
  selector: 'rc-invoice-print-page',
  imports: [Alert, BillPaper, DayPipe, Icon, InvoiceSheet, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let i = data.value();
      @if (i.head; as h) {
        <rc-bill-paper [heading]="'staff.bill.numbered' | t: { n: i.number ?? '' }" [head]="h">
          <a rcPaperActions class="rc-btn" [routerLink]="['/billing', i.id]"><rc-icon name="back" />{{ 'staff.back' | t }}</a>
          <p>{{ 'staff.bill.day' | t }}: {{ i.day | day }}@if (h.practitioner) {<br />{{ 'staff.bill.practitioner' | t }}: {{ h.practitioner }}}</p>
          <rc-invoice-sheet [invoice]="i" />
          @if (h.note) {<p class="rc-muted">{{ h.note }}</p>}
        </rc-bill-paper>
      } @else {<rc-alert>{{ 'staff.bill.notIssued' | t }}</rc-alert>}
    }
  `,
})
export default class InvoicePrintPage {
  readonly id = input.required<string>();
  private readonly api = inject(BillingApi);
  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.invoice(params) });
}
