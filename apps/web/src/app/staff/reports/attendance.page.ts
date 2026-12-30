import { ChangeDetectionStrategy, Component, computed, inject, input, resource } from '@angular/core';
import { Router } from '@angular/router';
import type { AttendanceReport } from '@rivecore/contracts';
import { Field, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { I18n, listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchStore } from '../branch.store';
import { injectPeriod, monthStart, ReportFrame, type Table } from '../report-frame';
import { TeamApi } from '../team-api';
import { DAY, hours } from '../team/team-text';

type Row = AttendanceReport['rows'][number];
type Day = NonNullable<AttendanceReport['days']>[number];
/** The sums of one person; the same on the screen, on paper and in the file. */
const SUMS: { label: string; of: (r: Row) => string | number }[] = [
  { label: 'staff.report.workingDays', of: (r) => r.due }, { label: 'staff.team.daysWorked', of: (r) => r.worked }, { label: 'staff.report.extraDays', of: (r) => r.extra }, { label: 'staff.team.daysLeave', of: (r) => r.leavePaid + r.leaveUnpaid }, { label: 'staff.team.day.absent', of: (r) => r.absent },
  { label: 'staff.team.timesLate', of: (r) => r.late }, { label: 'staff.team.missed', of: (r) => r.missed }, { label: 'staff.team.hours', of: (r) => hours(r.minutes) }, { label: 'staff.team.overtime', of: (r) => hours(r.overtime) },
];
const DAYS = ['staff.team.dayName', 'staff.report.attendance', 'staff.team.in', 'staff.team.out', 'staff.team.hours', 'staff.report.lateBy'];

/** Who worked, was away, late or absent in any period; for one person day by day (AT-11). */
@Component({
  selector: 'rc-attendance-report',
  imports: [DayPipe, Field, InputDirective, LoadState, Pager, ReportFrame, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-report-frame [heading]="'staff.report.attendance' | t" kind="team_attendance" [period]="period()" [table]="table" [chosen]="name()">
      <rc-field rcFilter [label]="'staff.team.person' | t"><select #s rcInput (change)="choose(s.value)"><option value="">{{ 'staff.report.everybody' | t }}</option>@for (x of all(); track x.id) {<option [value]="x.id" [selected]="x.id === person()">{{ x.name }}</option>}</select></rc-field>
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @if (one(); as r) {
          <dl class="rc-card rc-facts">@for (s of sums; track s.label) {<div><dt>{{ s.label | t }}</dt><dd>{{ s.of(r) }}</dd></div>}</dl>
          <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="r.name"><table class="rc-table">
            <thead><tr>@for (h of heads; track h; let n = $index) {<th scope="col" [class.rc-num]="n > 1">{{ h | t }}</th>}</tr></thead>
            <tbody>@for (d of days.rows(); track d.day) {<tr><th scope="row">{{ d.day | day }}</th><td>{{ what(d) }}</td><td class="rc-num">{{ d.in }}</td><td class="rc-num">{{ d.out }}</td><td class="rc-num">{{ d.minutes ? time(d.minutes) : '' }}</td><td class="rc-num">{{ d.late ? time(d.late) : '' }}</td></tr>}
              @empty {<tr><td [attr.colspan]="heads.length">{{ 'staff.report.nothingHere' | t }}</td></tr>}</tbody></table></div><rc-pager [of]="days" />
        } @else {
          <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.attendance' | t"><table class="rc-table">
            <thead><tr><th scope="col">{{ 'staff.team.person' | t }}</th>@if (branches()) {<th scope="col">{{ 'staff.branch' | t }}</th>}@for (s of sums; track s.label) {<th scope="col" class="rc-num">{{ s.label | t }}</th>}</tr></thead>
            <tbody>@for (r of people.rows(); track r.id) {<tr><th scope="row">{{ r.name }}</th>@if (branches()) {<td>{{ r.branch }}</td>}@for (s of sums; track s.label) {<td class="rc-num">{{ s.of(r) }}</td>}</tr>}
              @empty {<tr><td [attr.colspan]="sums.length + (branches() ? 2 : 1)">{{ 'staff.report.noTeam' | t }}</td></tr>}</tbody></table></div><rc-pager [of]="people" />
        }
      }
    </rc-report-frame>
  `,
  styles: `dl { margin: 0; } dd { font-size: var(--rc-text-lg); font-variant-numeric: tabular-nums; }`,
})
export default class AttendanceReportPage {
  // In the address, so that Back, Reload and a bookmark work.
  readonly from = input<string>();
  readonly to = input<string>();
  readonly branch = input<string>();
  readonly person = input<string>();
  private readonly api = inject(TeamApi);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  private readonly store = inject(BranchStore);
  protected readonly sums = SUMS;
  protected readonly heads = DAYS;
  protected readonly time = hours;
  private readonly dates = injectPeriod(this.from, this.to, this.branch, monthStart);
  protected readonly period = computed(() => ({ ...this.dates(), ...(this.person() ? { personId: this.person() } : {}) }));
  protected readonly data = resource({ params: () => this.period(), loader: ({ params }) => this.api.report(params) });
  protected readonly all = computed(() => (this.data.hasValue() ? this.data.value().rows : []));
  protected readonly one = computed(() => this.all().find((r) => r.id === this.person()));
  protected readonly name = computed(() => this.one()?.name);
  protected readonly branches = computed(() => !this.period().branchId && this.store.all().length > 1);
  protected readonly people = listPages(() => this.all(), () => this.period());
  protected readonly days = listPages(() => (this.data.hasValue() ? this.data.value().days : []), () => this.period());

  protected choose = (person: string) => void this.router.navigate([], { queryParams: { person: person || null }, queryParamsHandling: 'merge' });
  protected what = (d: Day) => [this.i18n.t(DAY[d.status].label), d.rejected ?? d.holiday ?? d.leave, d.missed && this.i18n.t('staff.team.missed')].filter(Boolean).join(', ');
  protected readonly table = (r: AttendanceReport): Table => {
    const t = (key: string) => this.i18n.t(key), rows = this.person() ? r.rows.filter((x) => x.id === this.person()) : r.rows;
    return [
      [t('staff.team.person'), t('staff.branch'), ...SUMS.map((s) => t(s.label))], ...rows.map((x) => [x.name, x.branch, ...SUMS.map((s) => s.of(x))]),
      ...(r.days ? [[], DAYS.map(t), ...r.days.map((d) => [d.day, this.what(d), d.in, d.out, d.minutes ? hours(d.minutes) : '', d.late ? hours(d.late) : ''])] : []),
    ];
  };
}
