import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import type { RevenueReport } from '@rivecore/contracts';
import { LoadState, Pager, TableCards } from '@rivecore/ui';
import { I18n, listPages, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { MoneyPipe } from '../money';
import { injectPeriod, monthStart, ReportFrame, type Table } from '../report-frame';

/** What was invoiced, without tax, less credit notes: by service, practitioner and branch (RP-3). */
@Component({
  selector: 'rc-revenue-report',
  imports: [LoadState, MoneyPipe, Pager, ReportFrame, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-report-frame [heading]="'staff.report.revenue' | t" kind="revenue" [period]="period()" [table]="table">
      <p class="rc-muted">{{ 'staff.report.revenueText' | t }}</p>
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @let r = data.value();
        <dl class="rc-card rc-facts"><div><dt>{{ 'staff.report.revenue' | t }}</dt><dd>{{ r.revenue | money }}</dd></div><div><dt>{{ 'staff.report.invoices' | t }}</dt><dd>{{ r.invoices }}</dd></div><div><dt>{{ 'staff.bill.tax' | t }}</dt><dd>{{ r.tax | money }}</dd></div>
          <div><dt>{{ 'staff.report.discounts' | t }}</dt><dd>{{ r.discounts | money }}</dd></div><div><dt>{{ 'staff.report.credits' | t }}</dt><dd>{{ r.credits | money }}</dd></div><div><dt>{{ 'staff.report.refunds' | t }}</dt><dd>{{ r.refunds | money }}</dd></div></dl>
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.byService' | t"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.report.byService' | t }}</th><th scope="col" class="rc-num">{{ 'staff.bill.quantity' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.revenue' | t }}</th></tr></thead>
          <tbody>@for (x of pages.rows(); track x.name) {<tr><th scope="row">{{ x.name }}</th><td class="rc-num">{{ x.quantity }}</td><td class="rc-num">{{ x.revenue | money }}</td></tr>} @empty {<tr><td colspan="3">{{ 'staff.report.noInvoices' | t }}</td></tr>}</tbody></table></div><rc-pager [of]="pages" />
        <div class="two">
          @for (g of [{ label: 'staff.report.byPractitioner', rows: r.byPractitioner }, { label: 'staff.report.byBranch', rows: r.byBranch }]; track g.label) {
            @if (g.rows.length) {
              <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="g.label | t"><table class="rc-table">
                <thead><tr><th scope="col">{{ g.label | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.revenue' | t }}</th></tr></thead>
                <tbody>@for (x of g.rows; track $index) {<tr><th scope="row">{{ x.name || ('staff.report.nobody' | t) }}</th><td class="rc-num">{{ x.revenue | money }}</td></tr>}</tbody></table></div>
            }
          }
        </div>
      }
    </rc-report-frame>
  `,
  styles: `dl { margin: 0; } dd { font-size: var(--rc-text-lg); } .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); align-items: start; gap: var(--rc-space-4); }`,
})
export default class RevenuePage {
  readonly from = input<string>();
  readonly to = input<string>();
  readonly branch = input<string>();
  private readonly api = inject(BillingApi);
  private readonly i18n = inject(I18n);
  protected readonly period = injectPeriod(this.from, this.to, this.branch, monthStart);
  protected readonly data = resource({ params: () => this.period(), loader: ({ params }) => this.api.revenue(params) });
  protected readonly pages = listPages(() => (this.data.hasValue() ? this.data.value().byService : []));
  protected readonly table = (r: RevenueReport): Table => {
    const t = (key: string) => this.i18n.t(key), named = (rows: { name: string | null; revenue: string }[]) => rows.map((x) => [x.name || t('staff.report.nobody'), null, x.revenue]);
    return [
      [t('staff.report.byService'), t('staff.bill.quantity'), t('staff.report.revenue')], ...r.byService.map((x) => [x.name, x.quantity, x.revenue]), [],
      [t('staff.report.byPractitioner'), null, t('staff.report.revenue')], ...named(r.byPractitioner), [],
      [t('staff.report.byBranch'), null, t('staff.report.revenue')], ...named(r.byBranch), [],
      [t('staff.report.revenue'), null, r.revenue], [t('staff.bill.tax'), null, r.tax], [t('staff.report.discounts'), null, r.discounts], [t('staff.report.credits'), null, r.credits], [t('staff.report.refunds'), null, r.refunds],
    ];
  };
}
