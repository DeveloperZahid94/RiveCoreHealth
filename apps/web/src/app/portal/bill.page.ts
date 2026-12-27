import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import { LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { PortalPaper } from './paper';
import { PortalApi } from './portal-api';
import { BILL_STATUS, DayPipe, MoneyPipe } from './portal-text';

@Component({
  selector: 'rc-portal-bill-page',
  imports: [DayPipe, LoadState, MoneyPipe, PortalPaper, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let i = data.value();
      <rc-portal-paper [heading]="'portal.bill.title' | t: { n: i.number }" [head]="i.head">
        <p><strong>{{ i.head.patient }}</strong><br />{{ i.day | day: 'short' }}@if (i.practitioner) {<br />{{ i.practitioner }}}@if (i.head.taxNumber) {<br />{{ 'portal.bill.taxNumber' | t: { n: i.head.taxNumber } }}} <br /><span class="rc-badge" [class]="status[i.status].badge">{{ status[i.status].label | t }}</span></p>
        <ul>@for (l of i.items; track $index) {<li><span>{{ l.name }}<br /><span class="rc-muted">{{ l.quantity }} × {{ l.unitPrice | money }}@if (+l.discount) {, {{ 'portal.bill.discount' | t }} {{ l.discount | money }}}@if (l.taxName) {, {{ l.taxName }} {{ l.taxRate }}%}</span></span><span>{{ l.total | money }}</span></li>}</ul>
        <dl><dt>{{ 'portal.bill.net' | t }}</dt><dd>{{ i.net | money }}</dd><dt>{{ 'portal.bill.tax' | t }}</dt><dd>{{ i.tax | money }}</dd><dt class="strong">{{ 'portal.bill.total' | t }}</dt><dd class="strong">{{ i.total | money }}</dd>
          @for (c of i.creditNotes; track c.number) {<dt>{{ 'portal.bill.credit' | t }} {{ c.number }}, {{ c.day | day: 'short' }}</dt><dd>-{{ c.amount | money }}</dd>}
          @for (p of i.payments; track p.number) {<dt>{{ 'portal.bill.payment' | t }} {{ p.number }}, {{ p.day | day: 'short' }}</dt><dd>-{{ p.amount | money }}</dd>}
          @for (r of i.refunds; track r.number) {<dt>{{ 'portal.bill.refund' | t }} {{ r.number }}, {{ r.day | day: 'short' }}</dt><dd>{{ r.amount | money }}</dd>}
          <dt class="strong">{{ 'portal.bill.due' | t }}</dt><dd class="strong">{{ i.due | money }}</dd></dl>
        @if (i.note) {<p>{{ i.note }}</p>}
      </rc-portal-paper>
    }
  `,
  styles: `
    ul { margin: 0; padding: 0; list-style: none; } li { display: flex; justify-content: space-between; gap: var(--rc-space-3); padding-block: var(--rc-space-2); border-block-end: 1px solid var(--rc-border); } li > :last-child { flex: none; }
    dl { display: grid; grid-template-columns: 1fr auto; gap: var(--rc-space-2) var(--rc-space-4); margin: 0; } dd { margin: 0; text-align: end; } .strong { font-weight: 700; }
  `,
})
export default class BillPage {
  readonly id = input.required<string>();
  private readonly api = inject(PortalApi);
  protected readonly status = BILL_STATUS;
  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.invoice(params) });
}
