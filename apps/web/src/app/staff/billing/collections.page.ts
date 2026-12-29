import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import type { CollectionsReport } from '@rivecore/contracts';
import { LoadState, TableCards } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { MoneyPipe } from '../money';
import { injectPeriod, ReportFrame, type Table } from '../report-frame';

/** What was taken today, per person, method and branch: to count the drawer against (BL-8). */
@Component({
  selector: 'rc-collections-page',
  imports: [LoadState, MoneyPipe, ReportFrame, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-report-frame [heading]="'staff.collect.title' | t" kind="collections" [period]="period()" [table]="table">
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @let r = data.value();
        @if (r.onlyMine) {<p class="rc-muted">{{ 'staff.collect.onlyMine' | t }}</p>}
        <dl class="rc-card rc-facts"><div><dt>{{ 'staff.collect.taken' | t }}</dt><dd>{{ r.taken | money }}</dd></div><div><dt>{{ 'staff.collect.givenBack' | t }}</dt><dd>{{ r.givenBack | money }}</dd></div><div><dt>{{ 'staff.collect.net' | t }}</dt><dd>{{ r.net | money }}</dd></div>
          @for (m of r.byMethod; track m.name) {<div><dt>{{ m.name }}</dt><dd>{{ m.net | money }}</dd></div>}</dl>
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.collect.title' | t"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.collect.person' | t }}</th><th scope="col">{{ 'staff.branch' | t }}</th><th scope="col">{{ 'staff.pay.method' | t }}</th><th scope="col" class="rc-num">{{ 'staff.pay.payments' | t }}</th>
            <th scope="col" class="rc-num">{{ 'staff.collect.taken' | t }}</th><th scope="col" class="rc-num">{{ 'staff.collect.givenBack' | t }}</th><th scope="col" class="rc-num">{{ 'staff.collect.net' | t }}</th></tr></thead>
          <tbody>@for (x of r.rows; track $index) {<tr><th scope="row">{{ x.person }}</th><td>{{ x.branch }}</td><td>{{ x.method }}</td><td class="rc-num">{{ x.count }}</td><td class="rc-num">{{ x.taken | money }}</td><td class="rc-num">{{ x.givenBack | money }}</td><td class="rc-num">{{ x.net | money }}</td></tr>}
            @empty {<tr><td colspan="7">{{ 'staff.collect.nothing' | t }}</td></tr>}</tbody></table></div>
      }
    </rc-report-frame>
  `,
  styles: `dl { margin: 0; } dd { font-size: var(--rc-text-lg); }`,
})
export default class CollectionsPage {
  readonly from = input<string>();
  readonly to = input<string>();
  readonly branch = input<string>();
  private readonly api = inject(BillingApi);
  private readonly i18n = inject(I18n);
  protected readonly period = injectPeriod(this.from, this.to, this.branch, (last) => last);
  protected readonly data = resource({ params: () => this.period(), loader: ({ params }) => this.api.collections(params) });
  protected readonly table = (r: CollectionsReport): Table => [
    ['staff.collect.person', 'staff.branch', 'staff.pay.method', 'staff.pay.payments', 'staff.collect.taken', 'staff.collect.givenBack', 'staff.collect.net'].map((k) => this.i18n.t(k)),
    ...r.rows.map((x) => [x.person, x.branch, x.method, x.count, x.taken, x.givenBack, x.net]),
  ];
}
