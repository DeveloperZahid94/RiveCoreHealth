import { ChangeDetectionStrategy, Component, computed, inject, input, resource } from '@angular/core';
import type { BranchesReport } from '@rivecore/contracts';
import { LoadState, TableCards } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { MoneyPipe } from '../money';
import { injectPeriod, monthStart, ReportFrame, type Table } from '../report-frame';
import { shownFigures } from './figures';

/** The branches side by side (RP-9). */
@Component({
  selector: 'rc-branches-report',
  imports: [LoadState, MoneyPipe, ReportFrame, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-report-frame [heading]="'staff.report.branches' | t" kind="branches" [period]="period()" [table]="table" [byBranch]="false">
      <p class="rc-muted">{{ 'staff.report.branchesText' | t }}</p>
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.branches' | t"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.branch' | t }}</th>@for (f of figures(); track f.key) {<th scope="col" class="rc-num">{{ f.label | t }}</th>}</tr></thead>
          <tbody>@for (b of data.value().rows; track $index) {<tr><th scope="row">{{ b.name }} @if (b.closed) {<span class="rc-badge">{{ 'staff.report.closedBranch' | t }}</span>}</th>
            @for (f of figures(); track f.key) {<td class="rc-num">@if (f.money) {{{ $any(b[f.key]) | money }}} @else {{{ b[f.key] }}}</td>}</tr>}</tbody></table></div>
      }
    </rc-report-frame>
  `,
})
export default class BranchesReportPage {
  readonly from = input<string>();
  readonly to = input<string>();
  private readonly api = inject(BillingApi);
  private readonly i18n = inject(I18n);
  protected readonly period = injectPeriod(this.from, this.to, () => undefined, monthStart);
  protected readonly data = resource({ params: () => this.period(), loader: ({ params }) => this.api.branches(params) });
  protected readonly figures = computed(() => shownFigures(this.data.hasValue() ? this.data.value().rows : []));
  protected readonly table = (r: BranchesReport): Table => {
    const shown = shownFigures(r.rows);
    return [[this.i18n.t('staff.branch'), ...shown.map((f) => this.i18n.t(f.label))], ...r.rows.map((b) => [b.name, ...shown.map((f) => b[f.key])])];
  };
}
