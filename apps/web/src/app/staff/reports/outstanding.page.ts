import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { OutstandingReport } from '@rivecore/contracts';
import { LoadState, Pager, TableCards } from '@rivecore/ui';
import { I18n, listPages, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { ClinicStore } from '../clinic.store';
import { MoneyPipe } from '../money';
import { injectPeriod, ReportFrame, type Table } from '../report-frame';

const HEADS = ['staff.bill.patient', 'staff.report.days30', 'staff.report.days60', 'staff.report.days90', 'staff.report.older', 'staff.bill.total'];

/** Who owes how much, and for how long. */
@Component({
  selector: 'rc-outstanding-report',
  imports: [LoadState, MoneyPipe, Pager, ReportFrame, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-report-frame [heading]="'staff.report.outstanding' | t" kind="outstanding" [period]="period()" [table]="table" [dates]="false">
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @let r = data.value();
        <dl class="rc-card rc-facts"><div><dt>{{ 'staff.report.owed' | t }}</dt><dd>{{ r.owed | money }}</dd></div><div><dt>{{ 'staff.report.owedToPatients' | t }}</dt><dd>{{ r.owedToPatients | money }}</dd></div><div><dt>{{ 'staff.report.patients' | t }}</dt><dd>{{ r.patients }}</dd></div></dl>
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.outstanding' | t"><table class="rc-table">
          <thead><tr>@for (h of heads; track h; let first = $first) {<th scope="col" [class.rc-num]="!first">{{ h | t }}</th>}</tr></thead>
          <tbody>@for (x of pages.rows(); track x.patient?.id) {
            <tr><th scope="row">@if (x.patient; as p) {@if (store.can('patient.view')) {<a [routerLink]="['/patients', p.id, 'billing']">{{ p.fullName }}</a>} @else {{{ p.fullName }}}&ngsp;<span class="rc-muted">{{ p.mrn }}</span>} @else {{{ 'staff.bill.counter' | t }}}</th>
              <td class="rc-num">{{ x.days30 | money }}</td><td class="rc-num">{{ x.days60 | money }}</td><td class="rc-num">{{ x.days90 | money }}</td><td class="rc-num">{{ x.older | money }}</td><td class="rc-num"><strong>{{ x.total | money }}</strong></td></tr>
          } @empty {<tr><td colspan="6">{{ 'staff.bill.allPaid' | t }}</td></tr>}</tbody></table></div><rc-pager [of]="pages" />
      }
    </rc-report-frame>
  `,
  styles: `dl { margin: 0; } dd { font-size: var(--rc-text-lg); } th a { display: inline-flex; align-items: center; min-block-size: var(--rc-target); }`,
})
export default class OutstandingPage {
  readonly branch = input<string>();
  private readonly api = inject(BillingApi);
  private readonly i18n = inject(I18n);
  protected readonly store = inject(ClinicStore);
  protected readonly heads = HEADS;
  protected readonly period = injectPeriod(() => undefined, () => undefined, this.branch, (last) => last);
  protected readonly data = resource({ params: () => this.period().branchId, loader: ({ params }) => this.api.outstanding(params) });
  protected readonly pages = listPages(() => (this.data.hasValue() ? this.data.value().rows : []));
  protected readonly table = (r: OutstandingReport): Table => [
    [this.i18n.t('staff.bill.number'), ...HEADS.map((h) => this.i18n.t(h))],
    ...r.rows.map((x) => [x.patient?.mrn ?? '', x.patient?.fullName ?? this.i18n.t('staff.bill.counter'), x.days30, x.days60, x.days90, x.older, x.total]),
  ];
}
