import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { TeamMonths } from '@rivecore/contracts';
import { localDay } from '@rivecore/domain';
import { Alert, EmptyState, LoadState } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BillingApi } from '../billing-api';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { saveCsv } from '../csv-file';
import { injectSaved } from '../forms';
import { TeamApi } from '../team-api';
import { StepPicker } from './step-picker';
import { addDays, addMonths, DAY, hours, monthName, WEEKDAYS, weekday } from './team-text';

/** Everybody's month in one table, with the sums the salaries use (AT-8). */
@Component({
  selector: 'rc-team-month',
  imports: [Alert, BranchPicker, DayPipe, EmptyState, LoadState, RouterLink, StepPicker, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.team.month' | t }}</h1><div class="rc-row"><rc-branch-picker /><rc-step-picker [text]="name(month())" (step)="move($event)" />
      <button type="button" class="rc-btn" [disabled]="saving() || !data.hasValue()" [attr.aria-busy]="saving()" (click)="save()">{{ 'staff.frame.csv' | t }}</button></div></div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      @if (d.closed) {<rc-alert kind="info">{{ 'staff.team.closed' | t }}</rc-alert>}
      @if (d.people.length) {
        <div class="wrap" tabindex="0" role="region" [attr.aria-label]="name(month())"><table>
          <thead><tr><th scope="col" class="who">{{ 'staff.team.person' | t }}</th>@for (x of d.people[0].days; track x.day) {<th scope="col" class="d" [class.today]="x.day === d.today"><span class="rc-spoken">{{ x.day | day }}</span><span aria-hidden="true">{{ +x.day.slice(8) }}<br /><small>{{ initial(x.day) }}</small></span></th>}
            @for (s of sums; track s.label) {<th scope="col" class="sum">{{ s.label | t }}</th>}</tr></thead>
          <tbody>@for (p of d.people; track p.id) {<tr><th scope="row" class="who"><a [routerLink]="['/team/people', p.id]" [queryParams]="{ month: month() }">{{ p.name }}</a></th>
            @for (x of p.days; track x.day) {@let k = kinds[x.status]; <td class="d" [title]="tip(x)"><span [class]="'mark ' + k.tone" [class.flag]="x.late || x.missed"><span aria-hidden="true">{{ k.short }}</span><span class="rc-spoken">{{ x.status === 'upcoming' ? '' : tip(x) }}</span></span></td>}
            @for (s of sums; track s.label) {<td class="sum">{{ s.of(p.totals) }}</td>}</tr>}</tbody></table></div>
        <ul class="legend">@for (k of legend; track k.label) {<li><span [class]="'mark ' + k.tone" aria-hidden="true">{{ k.short }}</span>{{ k.label | t }}</li>}<li><span class="mark success flag" aria-hidden="true">✓</span>{{ 'staff.team.lateOrMissed' | t }}</li></ul>
      } @else {<rc-empty-state icon="badge" [heading]="'staff.team.nobody' | t" [text]="'staff.team.nobodyText' | t"><a class="rc-btn rc-btn-primary" routerLink="/team/people">{{ 'staff.team.people' | t }}</a></rc-empty-state>}
    }
  `,
  styles: `
    .rc-page-head { margin: 0; } .wrap { position: relative; overflow-x: auto; border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); } table { border-collapse: separate; border-spacing: 0; inline-size: 100%; }
    th, td { padding: var(--rc-space-2) 2px; border-block-end: 1px solid var(--rc-border); text-align: center; white-space: nowrap; } thead th { color: var(--rc-text-muted); font-size: var(--rc-text-xs); } tbody tr:last-child > * { border-block-end: 0; }
    .who { position: sticky; z-index: 1; inset-inline-start: 0; padding-inline: var(--rc-space-4); background: var(--rc-surface-raised); text-align: start; } .who a { display: inline-flex; align-items: center; min-block-size: 32px; } .sum { padding-inline: var(--rc-space-3); font-variant-numeric: tabular-nums; } .today { color: var(--rc-brand-strong); } small { font-weight: 400; }
    .mark { position: relative; display: inline-grid; place-items: center; inline-size: 1.6rem; block-size: 1.6rem; border-radius: 6px; font-size: var(--rc-text-xs); font-weight: 700; color: var(--rc-text-muted); }
    .success { background: var(--rc-success-soft); color: var(--rc-success); } .warning { background: var(--rc-warning-soft); color: var(--rc-warning); } .danger { background: var(--rc-danger-soft); color: var(--rc-danger); } .info { background: var(--rc-info-soft); color: var(--rc-info); }
    .flag { box-shadow: inset 0 0 0 2px var(--rc-danger); } .legend { display: flex; flex-wrap: wrap; gap: var(--rc-space-2) var(--rc-space-4); margin: 0; padding: 0; list-style: none; color: var(--rc-text-muted); font-size: var(--rc-text-sm); } .legend li { display: flex; align-items: center; gap: var(--rc-space-2); }
    @media (max-width: 600px) { .who { max-inline-size: 8.5rem; padding-inline: var(--rc-space-3); white-space: normal; } }
  `,
})
export default class TeamMonthPage {
  private readonly api = inject(TeamApi);
  private readonly billing = inject(BillingApi);
  private readonly i18n = inject(I18n);
  private readonly notices = injectSaved();
  private readonly branch = inject(BranchStore);
  protected readonly kinds = DAY;
  protected readonly legend = [DAY.present, DAY.half, DAY.absent, DAY.leave, DAY.holiday, DAY.off, DAY.extra];
  protected readonly sums: { label: string; of: (t: TeamMonths['people'][number]['totals']) => string | number }[] = [
    { label: 'staff.team.daysWorked', of: (t) => t.worked + t.extra }, { label: 'staff.team.daysLeave', of: (t) => t.leavePaid + t.leaveUnpaid }, { label: 'staff.team.day.absent', of: (t) => t.absent }, { label: 'staff.team.timesLate', of: (t) => t.late },
    { label: 'staff.team.hours', of: (t) => hours(t.minutes) }, { label: 'staff.team.overtime', of: (t) => hours(t.overtime) },
  ];
  protected readonly name = monthName;
  protected readonly month = linkedSignal(() => localDay(new Date(), this.branch.branch()?.timezone ?? 'UTC').slice(0, 7));
  protected readonly data = resource({ params: () => { const branch = this.branch.id(); return branch ? { branch, month: this.month() } : undefined; }, loader: ({ params: p }) => this.api.month(p.branch, p.month) });
  protected readonly saving = signal(false);
  private readonly words = computed(() => Object.fromEntries(Object.entries(DAY).map(([k, v]) => [k, this.i18n.t(v.label)])));
  protected initial = (day: string) => WEEKDAYS[weekday(day) - 1].short[0];
  protected move = (n: number) => this.month.update((m) => addMonths(m, n));
  protected tip = (x: TeamMonths['people'][number]['days'][number]) => [x.holiday ?? x.leave ?? this.words()[x.status], x.in && `${x.in}${x.out ? `–${x.out}` : ''}`, x.late && this.i18n.t('staff.team.late', { time: hours(x.late) }), x.missed && this.i18n.t('staff.team.missed')].filter(Boolean).join(', ');
  /** From the server again: the export is written to the log (RP-6). */
  protected async save(): Promise<void> {
    const branchId = this.branch.id(), from = `${this.month()}-01`;
    if (!branchId) return;
    this.saving.set(true);
    try {
      const d = await this.billing.export<TeamMonths>('attendance', { from, to: addDays(`${addMonths(this.month(), 1)}-01`, -1), branchId });
      saveCsv(`attendance-${this.month()}`, [[this.i18n.t('staff.team.person'), ...(d.people[0]?.days.map((x) => x.day) ?? []), ...this.sums.map((s) => this.i18n.t(s.label))], ...d.people.map((p) => [p.name, ...p.days.map((x) => this.tip(x)), ...this.sums.map((s) => s.of(p.totals))])]);
    } catch (e) {
      this.notices.failed(e);
    } finally {
      this.saving.set(false);
    }
  }
}
