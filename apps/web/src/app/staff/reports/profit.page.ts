import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import type { ProfitReport } from '@rivecore/contracts';
import { Alert, LoadState, TableCards } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { EXPENSE_LABEL } from '../billing/billing-text';
import { MoneyPipe } from '../money';
import { injectPeriod, ReportFrame, type Table } from '../report-frame';

const HEADS = ['staff.report.month', 'staff.report.revenue', 'staff.report.goods', 'staff.expense.title', 'staff.report.estimate'];
const NAME = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Revenue, less goods, less expenses, per month. Always called an estimate (RP-8). */
@Component({
  selector: 'rc-profit-report',
  imports: [Alert, LoadState, MoneyPipe, ReportFrame, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-report-frame [heading]="'staff.report.profit' | t" kind="profit" [period]="period()" [table]="table">
      <rc-alert kind="info">{{ 'staff.report.profitText' | t }}</rc-alert>
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @let r = data.value();
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.profit' | t"><table class="rc-table">
          <thead><tr>@for (h of heads; track h; let first = $first) {<th scope="col" [class.rc-num]="!first">{{ h | t }}</th>}</tr></thead>
          <tbody>@for (m of r.months; track m.month) {<tr><th scope="row">{{ name(m.month) }}</th><td class="rc-num">{{ m.revenue | money }}</td><td class="rc-num">{{ m.costOfGoods | money }}</td><td class="rc-num">{{ m.expenses | money }}</td><td class="rc-num"><strong>{{ m.profit | money }}</strong></td></tr>}</tbody>
          <tfoot><tr><th scope="row">{{ 'staff.bill.total' | t }}</th><td class="rc-num">{{ r.revenue | money }}</td><td class="rc-num">{{ r.costOfGoods | money }}</td><td class="rc-num">{{ r.expenses | money }}</td><td class="rc-num"><strong>{{ r.profit | money }}</strong></td></tr></tfoot></table></div>
        @if (r.byCategory.length) {
          <div class="rc-table-wrap small" tabindex="0" role="region" [attr.aria-label]="'staff.expense.title' | t"><table class="rc-table">
            <thead><tr><th scope="col">{{ 'staff.expense.title' | t }}</th><th scope="col" class="rc-num">{{ 'staff.pay.amount' | t }}</th></tr></thead>
            <tbody>@for (c of r.byCategory; track c.category) {<tr><th scope="row">{{ label[c.category] | t }}</th><td class="rc-num">{{ c.amount | money }}</td></tr>}</tbody></table></div>
        }
      }
    </rc-report-frame>
  `,
  styles: `.small { max-inline-size: 28rem; } tfoot :is(th, td) { border-block-start: 2px solid var(--rc-border-strong); }`,
})
export default class ProfitPage {
  readonly from = input<string>();
  readonly to = input<string>();
  readonly branch = input<string>();
  private readonly api = inject(BillingApi);
  private readonly i18n = inject(I18n);
  protected readonly heads = HEADS;
  protected readonly label = EXPENSE_LABEL;
  /** From January, unless something else is asked for. */
  protected readonly period = injectPeriod(this.from, this.to, this.branch, (last) => `${last.slice(0, 4)}-01-01`);
  protected readonly data = resource({ params: () => this.period(), loader: ({ params }) => this.api.profit(params) });
  protected name = (month: string) => NAME.format(new Date(`${month}-01T00:00:00Z`));
  protected readonly table = (r: ProfitReport): Table => [
    HEADS.map((h) => this.i18n.t(h)), ...r.months.map((m) => [m.month, m.revenue, m.costOfGoods, m.expenses, m.profit]), [this.i18n.t('staff.bill.total'), r.revenue, r.costOfGoods, r.expenses, r.profit],
  ];
}
