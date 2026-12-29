import { ChangeDetectionStrategy, Component, computed, inject, input, resource } from '@angular/core';
import type { AppointmentsReport } from '@rivecore/contracts';
import { addDays } from '@rivecore/domain';
import { Alert, LoadState, Pager, TableCards } from '@rivecore/ui';
import { I18n, listPages, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { ColumnChart } from '../column-chart';
import { injectPeriod, ReportFrame, type Table } from '../report-frame';
import { percent, weekdayName } from './figures';

/** How many appointments, who did not come, how full the working hours were (RP-2). */
@Component({
  selector: 'rc-appointments-report',
  imports: [Alert, ColumnChart, LoadState, Pager, ReportFrame, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-report-frame [heading]="'staff.report.appointments' | t" kind="appointments" [period]="period()" [table]="table">
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @let r = data.value();
        @if (r.onlyMine) {<rc-alert kind="info">{{ 'staff.report.onlyMine' | t }}</rc-alert>}
        <dl class="rc-card rc-facts"><div><dt>{{ 'staff.report.appointments' | t }}</dt><dd>{{ r.total }}</dd></div><div><dt>{{ 'staff.report.came' | t }}</dt><dd>{{ r.came }}</dd></div>
          <div><dt>{{ 'staff.report.noShow' | t }}</dt><dd>{{ r.noShow }} @if (r.noShow) {<small>({{ percent(r.noShow, r.came + r.noShow) }})</small>}</dd></div><div><dt>{{ 'staff.report.cancelled' | t }}</dt><dd>{{ r.cancelled }}</dd></div>
          @if (r.ahead) {<div><dt>{{ 'staff.report.ahead' | t }}</dt><dd>{{ r.ahead }}</dd></div>}@if (r.unknown) {<div><dt>{{ 'staff.report.unknown' | t }}</dt><dd>{{ r.unknown }}</dd></div>}
          <div><dt>{{ 'staff.report.online' | t }}</dt><dd>{{ r.online }}</dd></div><div><dt>{{ 'staff.report.walkIns' | t }}</dt><dd>{{ r.walkIns }}</dd></div></dl>
        <p class="rc-muted">{{ 'staff.report.noShowText' | t }}</p>
        @if (r.total) {<section class="rc-card rc-stack"><h2>{{ 'staff.report.byWeekday' | t }}</h2><rc-column-chart [columns]="days()" />
          <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.byWeekday' | t"><table class="rc-table rc-table-compact"><thead><tr><th scope="col">{{ 'staff.report.weekday' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.appointments' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.noShow' | t }}</th></tr></thead>
            <tbody>@for (d of r.byWeekday; track d.weekday) {<tr><th scope="row">{{ name(d.weekday) }}</th><td class="rc-num">{{ d.total }}</td><td class="rc-num">{{ d.noShow }}</td></tr>}</tbody></table></div></section>}
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.byPractitioner' | t"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.report.byPractitioner' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.appointments' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.came' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.noShow' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.cancelled' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.booked' | t }}</th></tr></thead>
          <tbody>@for (x of r.byPractitioner; track $index) {<tr><th scope="row">{{ x.name }}</th><td class="rc-num">{{ x.total }}</td><td class="rc-num">{{ x.came }}</td><td class="rc-num">{{ x.noShow }}</td><td class="rc-num">{{ x.cancelled }}</td><td class="rc-num">{{ percent(x.bookedMinutes, x.workingMinutes) }}</td></tr>} @empty {<tr><td colspan="6">{{ 'staff.report.noAppointments' | t }}</td></tr>}</tbody></table></div>
        @if (r.byService.length) {<div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.byService' | t"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.report.byService' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.appointments' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.noShow' | t }}</th></tr></thead>
          <tbody>@for (x of pages.rows(); track x.name) {<tr><th scope="row">{{ x.name }}</th><td class="rc-num">{{ x.total }}</td><td class="rc-num">{{ x.noShow }}</td></tr>}</tbody></table></div><rc-pager [of]="pages" />}
      }
    </rc-report-frame>
  `,
  styles: `dl { margin: 0; } dd { font-size: var(--rc-text-xl); } small { font-size: var(--rc-text-sm); }`,
})
export default class AppointmentsReportPage {
  readonly from = input<string>();
  readonly to = input<string>();
  readonly branch = input<string>();
  private readonly api = inject(BillingApi);
  private readonly i18n = inject(I18n);
  protected readonly percent = percent;
  protected readonly period = injectPeriod(this.from, this.to, this.branch, (last) => addDays(last, -29));
  protected readonly data = resource({ params: () => this.period(), loader: ({ params }) => this.api.appointments(params) });
  protected readonly pages = listPages(() => (this.data.hasValue() ? this.data.value().byService : []));
  protected name = (weekday: number) => weekdayName(weekday, 'long');
  protected readonly days = computed(() => (this.data.hasValue() ? this.data.value().byWeekday.map((d) => ({ label: weekdayName(d.weekday, 'short'), title: weekdayName(d.weekday, 'long'), value: d.total, text: String(d.total) })) : []));
  protected readonly table = (r: AppointmentsReport): Table => {
    const t = (key: string) => this.i18n.t(key);
    return [
      [t('staff.report.byPractitioner'), t('staff.report.appointments'), t('staff.report.came'), t('staff.report.noShow'), t('staff.report.cancelled'), t('staff.report.booked')],
      ...r.byPractitioner.map((x) => [x.name, x.total, x.came, x.noShow, x.cancelled, percent(x.bookedMinutes, x.workingMinutes)]), [],
      [t('staff.report.byService'), t('staff.report.appointments'), t('staff.report.noShow')], ...r.byService.map((x) => [x.name, x.total, x.noShow]), [],
      [t('staff.report.weekday'), t('staff.report.appointments'), t('staff.report.noShow')], ...r.byWeekday.map((x) => [this.name(x.weekday), x.total, x.noShow]), [],
      [t('staff.report.online'), r.online], [t('staff.report.walkIns'), r.walkIns],
    ];
  };
}
