import { ChangeDetectionStrategy, Component, computed, inject, input, resource } from '@angular/core';
import type { PatientsReport } from '@rivecore/contracts';
import { LoadState, TableCards } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { ColumnChart } from '../column-chart';
import { SEX_LABEL } from '../patients/patient-text';
import { injectPeriod, ReportFrame, type Table } from '../report-frame';
import { monthLong, monthShort, yearOfMonths } from './figures';

/** Who is new, who came back, and who they are. Numbers only, no patients (RP-5). */
@Component({
  selector: 'rc-patients-report',
  imports: [ColumnChart, LoadState, ReportFrame, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-report-frame [heading]="'staff.report.patients' | t" kind="patients" [period]="period()" [table]="table">
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @let r = data.value();
        <dl class="rc-card rc-facts"><div><dt>{{ 'staff.report.registered' | t }}</dt><dd>{{ r.registered }}</dd></div><div><dt>{{ 'staff.report.registeredOnline' | t }}</dt><dd>{{ r.online }}</dd></div>
          <div><dt>{{ 'staff.report.seen' | t }}</dt><dd>{{ r.seen }}</dd></div><div><dt>{{ 'staff.report.visits' | t }}</dt><dd>{{ r.visits }}</dd></div>
          <div><dt>{{ 'staff.report.firstTime' | t }}</dt><dd>{{ r.firstTime }}</dd></div><div><dt>{{ 'staff.report.returning' | t }}</dt><dd>{{ r.returning }}</dd></div></dl>
        <p class="rc-muted">{{ 'staff.report.returningText' | t }}</p>
        <div class="two">
          <section class="rc-card rc-stack"><h2>{{ 'staff.report.newByMonth' | t }}</h2><rc-column-chart [columns]="months()" />
            <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.newByMonth' | t"><table class="rc-table rc-table-compact"><thead><tr><th scope="col">{{ 'staff.report.month' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.registered' | t }}</th></tr></thead>
              <tbody>@for (x of r.byMonth; track x.month) {<tr><th scope="row">{{ long(x.month) }}</th><td class="rc-num">{{ x.registered }}</td></tr>}</tbody></table></div></section>
          <section class="rc-card rc-stack"><h2>{{ 'staff.report.byAge' | t }}</h2><rc-column-chart [columns]="ages()" />
            <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.byAge' | t"><table class="rc-table rc-table-compact"><thead><tr><th scope="col">{{ 'staff.report.age' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.seen' | t }}</th></tr></thead>
              <tbody>@for (x of ages(); track x.label) {<tr><th scope="row">{{ x.title }}</th><td class="rc-num">{{ x.value }}</td></tr>}</tbody></table></div>
            <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.bySex' | t"><table class="rc-table rc-table-compact"><thead><tr><th scope="col">{{ 'staff.report.bySex' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.seen' | t }}</th></tr></thead>
              <tbody>@for (x of r.bySex; track x.sex) {<tr><th scope="row">{{ sex[x.sex] | t }}</th><td class="rc-num">{{ x.count }}</td></tr>}</tbody></table></div></section>
        </div>
      }
    </rc-report-frame>
  `,
  styles: `dl { margin: 0; } dd { font-size: var(--rc-text-xl); } .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); align-items: start; gap: var(--rc-space-4); }`,
})
export default class PatientsReportPage {
  readonly from = input<string>();
  readonly to = input<string>();
  readonly branch = input<string>();
  private readonly api = inject(BillingApi);
  private readonly i18n = inject(I18n);
  protected readonly sex = SEX_LABEL;
  protected readonly long = monthLong;
  protected readonly period = injectPeriod(this.from, this.to, this.branch, yearOfMonths);
  protected readonly data = resource({ params: () => this.period(), loader: ({ params }) => this.api.patients(params) });
  protected readonly months = computed(() => (this.data.hasValue() ? this.data.value().byMonth.map((m) => ({ label: monthShort(m.month), title: monthLong(m.month), value: m.registered, text: String(m.registered) })) : []));
  protected readonly ages = computed(() => (this.data.hasValue() ? this.data.value().byAge.map((a) => {
    const label = a.to === null ? `${a.from}+` : `${a.from}–${a.to}`;
    return { label, title: this.i18n.t('staff.report.years', { ages: label }), value: a.count, text: String(a.count) };
  }) : []));
  protected readonly table = (r: PatientsReport): Table => {
    const t = (key: string, values?: Record<string, string>) => this.i18n.t(key, values);
    return [
      [t('staff.report.registered'), r.registered], [t('staff.report.registeredOnline'), r.online], [t('staff.report.seen'), r.seen], [t('staff.report.visits'), r.visits], [t('staff.report.firstTime'), r.firstTime], [t('staff.report.returning'), r.returning], [],
      [t('staff.report.month'), t('staff.report.registered')], ...r.byMonth.map((x) => [x.month.slice(0, 7), x.registered]), [],
      [t('staff.report.age'), t('staff.report.seen')], ...r.byAge.map((x) => [t('staff.report.years', { ages: x.to === null ? `${x.from}+` : `${x.from}–${x.to}` }), x.count]), [],
      [t('staff.report.bySex'), t('staff.report.seen')], ...r.bySex.map((x) => [t(SEX_LABEL[x.sex]), x.count]),
    ];
  };
}
