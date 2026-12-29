import { ChangeDetectionStrategy, Component, computed, inject, input, resource, signal } from '@angular/core';
import type { TrendsReport } from '@rivecore/contracts';
import { formatMoney } from '@rivecore/domain';
import { Field, InputDirective, LoadState, TableCards } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { ClinicStore } from '../clinic.store';
import { ColumnChart } from '../column-chart';
import { MoneyPipe } from '../money';
import { injectPeriod, ReportFrame, type Table } from '../report-frame';
import { monthLong, monthShort, shownFigures, yearOfMonths } from './figures';

/** Month by month: one measure drawn, all of them in the table (RP-9). */
@Component({
  selector: 'rc-trends-report',
  imports: [ColumnChart, Field, InputDirective, LoadState, MoneyPipe, ReportFrame, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-report-frame [heading]="'staff.report.trends' | t" kind="trends" [period]="period()" [table]="table">
      <rc-field rcFilter [label]="'staff.report.measure' | t"><select #m rcInput (change)="chosen.set(m.value)">@for (f of figures(); track f.key) {<option [value]="f.key" [selected]="f === measure()">{{ f.label | t }}</option>}</select></rc-field>
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @if (measure(); as f) {<section class="rc-card rc-stack"><h2>{{ f.label | t }}</h2><rc-column-chart [columns]="columns()" /></section>}
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.trends' | t"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.report.month' | t }}</th>@for (f of figures(); track f.key) {<th scope="col" class="rc-num">{{ f.label | t }}</th>}</tr></thead>
          <tbody>@for (x of data.value().months; track x.month) {<tr><th scope="row">{{ long(x.month) }}</th>@for (f of figures(); track f.key) {<td class="rc-num">@if (f.money) {{{ $any(x[f.key]) | money }}} @else {{{ x[f.key] }}}</td>}</tr>}</tbody></table></div>
      }
    </rc-report-frame>
  `,
})
export default class TrendsReportPage {
  readonly from = input<string>();
  readonly to = input<string>();
  readonly branch = input<string>();
  private readonly api = inject(BillingApi);
  private readonly i18n = inject(I18n);
  private readonly store = inject(ClinicStore);
  protected readonly long = monthLong;
  protected readonly period = injectPeriod(this.from, this.to, this.branch, yearOfMonths);
  protected readonly data = resource({ params: () => this.period(), loader: ({ params }) => this.api.trends(params) });
  protected readonly figures = computed(() => shownFigures(this.data.hasValue() ? this.data.value().months : []));
  protected readonly chosen = signal('');
  protected readonly measure = computed(() => this.figures().find((f) => f.key === this.chosen()) ?? this.figures()[0]);
  protected readonly columns = computed(() => {
    const f = this.measure(), clinic = this.store.clinic();
    if (!f || !this.data.hasValue()) return [];
    return this.data.value().months.map((x) => ({ label: monthShort(x.month), title: monthLong(x.month), value: Number(x[f.key]), text: f.money ? formatMoney(String(x[f.key]), clinic?.currency ?? 'USD', clinic?.locale) : String(x[f.key]) }));
  });
  protected readonly table = (r: TrendsReport): Table => {
    const shown = shownFigures(r.months);
    return [[this.i18n.t('staff.report.month'), ...shown.map((f) => this.i18n.t(f.label))], ...r.months.map((x) => [x.month.slice(0, 7), ...shown.map((f) => x[f.key])])];
  };
}
