import { ChangeDetectionStrategy, Component, computed, effect, inject, resource, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Leave, TeamDay } from '@rivecore/contracts';
import { localDay } from '@rivecore/domain';
import { Dialog, EmptyState, Icon, LoadState, Stat, TabPage, TabPages, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { AttendanceStore } from '../attendance/attendance.store';
import { CheckDialog } from '../attendance/check-dialog';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { MoneyPipe } from '../money';
import { TeamApi } from '../team-api';
import { DayFacts } from './day-facts';
import { LeaveForm } from './leave-form';
import { MonthCalendar } from './month-calendar';
import { ShiftCard } from './shift-card';
import { StepPicker } from './step-picker';
import { addMonths, hours, LEAVE, monthName, WEEKDAYS } from './team-text';

/** My own days, leave, holidays and payslips (AT-5, LV-1, PY-7). */
@Component({
  selector: 'rc-my-page',
  imports: [CheckDialog, DayFacts, DayPipe, Dialog, EmptyState, Icon, LeaveForm, LoadState, MoneyPipe, MonthCalendar, RouterLink, ShiftCard, Stat, StepPicker, TabPage, TableCards, TabPages, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.nav.my' | t }}</h1></div>
    @if (check.now(); as n) {
      <section class="hero" [class.here]="n.may === 'out'" aria-labelledby="my-now">
        <span class="clock"><rc-icon name="clock" /></span>
        <div><h2 id="my-now">{{ (n.may === 'out' ? 'staff.team.youAreHere' : n.minutes || cameToday() ? 'staff.team.youLeft' : 'staff.team.notYet') | t }}</h2>
          <p>@if (n.since; as s) {{{ 'staff.check.since' | t: { time: s.time } }}, }{{ 'staff.team.workedToday' | t: { time: time(n.minutes ?? 0) } }}</p></div>
        @if (n.may && !clinic.readOnly()) {<button type="button" class="rc-btn rc-btn-primary" (click)="checking.set(true)">{{ (n.may === 'out' ? 'staff.check.out' : 'staff.check.in') | t }}</button>}
      </section>
      @if (checking()) {<rc-check-dialog (done)="checked()" />}
      <rc-load-state [of]="data" />
    } @else if (!clinic.has('payroll')) {<rc-empty-state icon="clock" [heading]="'staff.team.notFor' | t" [text]="'staff.team.notForText' | t" />}
    @if (data.hasValue() || clinic.has('payroll')) {
      <rc-tabs [label]="'staff.nav.my' | t">
        @if (data.hasValue()) {
          @let d = data.value();
          <rc-tab-page key="days" [label]="'staff.team.calendar' | t">
            <div class="rc-card-head"><rc-step-picker [text]="name(month())" (step)="move($event)" /><p class="rc-muted">{{ 'staff.team.hoursOf' | t: { from: d.work.from, to: d.work.to } }}@if (off()) {. {{ 'staff.team.daysOff' | t: { days: off() } }}}</p></div>
            <ul class="rc-stats">
              <li><rc-stat icon="check" tone="success" [value]="d.totals.worked + d.totals.extra" [label]="'staff.team.daysWorked' | t" /></li>
              <li><rc-stat icon="clock" tone="brand" [value]="time(d.totals.minutes)" [label]="'staff.team.hours' | t" /></li>
              <li><rc-stat icon="signOut" tone="info" [value]="d.totals.leavePaid + d.totals.leaveUnpaid" [label]="'staff.team.daysLeave' | t" /></li>
              <li><rc-stat icon="close" [tone]="d.totals.absent ? 'danger' : 'plain'" [value]="d.totals.absent" [label]="'staff.team.day.absent' | t" /></li>
              <li><rc-stat icon="alert" [tone]="d.totals.late ? 'warning' : 'plain'" [value]="d.totals.late" [label]="'staff.team.timesLate' | t" /></li>
            </ul>
            <rc-month-calendar [days]="d.days" [today]="d.today" (picked)="show($event)" />
          </rc-tab-page>
          <rc-tab-page key="leave" [label]="'staff.team.leaves' | t">
            <div class="rc-card-head"><rc-step-picker [text]="'' + d.year" (step)="moveYear($event)" />@if (!clinic.readOnly()) {<button type="button" class="rc-btn rc-btn-primary" (click)="form().open()"><rc-icon name="plus" />{{ 'staff.team.leave.ask' | t }}</button>}</div>
            <ul class="rc-stats">@for (b of d.balances; track b.typeId) {<li><rc-stat icon="calendar" [tone]="b.paid ? 'brand' : 'plain'" [value]="b.left ?? b.used" [label]="b.left === null ? ('staff.team.leave.usedOf' | t: { name: b.name }) : ('staff.team.leave.leftOf' | t: { name: b.name, all: b.allowed ?? 0 })" /></li>}</ul>
            <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.team.leaves' | t"><table class="rc-table">
              <thead><tr><th scope="col">{{ 'staff.team.leave.kind' | t }}</th><th scope="col">{{ 'staff.team.leave.when' | t }}</th><th scope="col" class="rc-num">{{ 'staff.team.days' | t }}</th><th scope="col">{{ 'staff.field.status' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
              <tbody>@for (l of d.leaves; track l.id) {<tr><th scope="row">{{ l.type }}@if (l.note) {<br /><span class="rc-muted">{{ l.note }}</span>}</th><td>{{ l.firstDay | day }}@if (l.lastDay !== l.firstDay) { – {{ l.lastDay | day }}}</td><td class="rc-num">{{ l.days }}</td>
                <td><span class="rc-badge" [class]="status[l.status].badge"><rc-icon [name]="status[l.status].icon" />{{ status[l.status].label | t }}</span>@if (l.answer) {<br /><span class="rc-muted">{{ l.answer }}</span>}</td>
                <td>@if (l.status === 'asked' || (l.status === 'approved' && l.firstDay > d.today)) {<button type="button" class="rc-btn" [disabled]="busy()" [attr.aria-label]="('staff.team.leave.withdraw' | t) + ': ' + l.type + ', ' + (l.firstDay | day)" (click)="withdraw(l)">{{ 'staff.team.leave.withdraw' | t }}</button>}</td></tr>} @empty {<tr><td colspan="5">{{ 'staff.team.leave.none' | t }}</td></tr>}</tbody></table></div>
          </rc-tab-page>
          <rc-tab-page key="holidays" [label]="'staff.team.holidays' | t">
            <rc-step-picker [text]="'' + d.year" (step)="moveYear($event)" />
            <ul class="list">@for (h of d.holidays; track h.day) {<li class="rc-card"><rc-icon name="calendar" /><span><strong>{{ h.name }}</strong><br /><span class="rc-muted">{{ h.day | day: 'long' }}</span></span></li>} @empty {<li class="rc-muted">{{ 'staff.team.noHoliday' | t }}</li>}</ul>
            <p class="rc-muted">@if (off()) {{{ 'staff.team.daysOff' | t: { days: off() } }}}</p>
          </rc-tab-page>
        }
        @if (clinic.has('payroll')) {
          <rc-tab-page key="payslips" [label]="'staff.pay.slips' | t">
            <rc-load-state [of]="slips" />
            @if (slips.hasValue()) {<ul class="list">@for (p of slips.value(); track p.id) {<li class="rc-card"><rc-icon name="money" /><span class="grow"><strong>{{ name(p.month) }}</strong><br /><span class="rc-muted">{{ p.net | money }}@if (p.paidOn) {, {{ 'staff.pay.paidOn' | t: { day: (p.paidOn | day) } }}}</span></span><a class="rc-btn" [routerLink]="['/my/payslip', p.id]" [attr.aria-label]="'staff.openLabel' | t: { name: name(p.month) }">{{ 'staff.open' | t }}</a></li>} @empty {<li class="rc-muted">{{ 'staff.pay.noSlip' | t }}</li>}</ul>}
          </rc-tab-page>
        }
      </rc-tabs>
    }
    @if (data.hasValue()) {<rc-leave-form [mine]="data.value().balances" (saved)="data.reload()" />}
    <rc-dialog #dayDialog [heading]="picked() ? (picked()!.day | day: 'long') : ''" (closed)="picked.set(null)">
      @if (picked(); as p) {<div class="rc-stack"><rc-day-facts [day]="p" />@for (s of shifts(); track s.id) {<rc-shift-card [shift]="s" />}</div>}
      <button rcDialogActions type="button" class="rc-btn" (click)="dayDialog.close()">{{ 'staff.close' | t }}</button>
    </rc-dialog>
  `,
  styles: `
    .rc-page-head { margin: 0; } th .rc-muted { font-weight: 400; }
    .hero { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-4); padding: var(--rc-space-6); border-radius: var(--rc-radius-card); background: var(--rc-side); color: var(--rc-side-text); } .hero h2 { color: var(--rc-side-strong); font-size: var(--rc-text-lg); } .hero > div { flex: 1 1 14rem; } .hero .rc-btn { min-inline-size: 9rem; border-color: var(--rc-side-text); }
    .clock { display: grid; place-items: center; inline-size: 3rem; block-size: 3rem; border-radius: 50%; background: var(--rc-side-raised); color: var(--rc-side-strong); font-size: 1.25rem; } .here .clock { color: var(--rc-side-accent); }
    .list { display: grid; gap: var(--rc-space-3); margin: var(--rc-space-3) 0; padding: 0; list-style: none; } .list .rc-card { display: flex; align-items: center; gap: var(--rc-space-3); padding: var(--rc-space-4); } .grow { flex: 1; } .list rc-icon { color: var(--rc-brand); }
  `,
})
export default class MyPage {
  private readonly api = inject(TeamApi);
  private readonly notices = injectSaved();
  private readonly branch = inject(BranchStore);
  protected readonly clinic = inject(ClinicStore);
  protected readonly check = inject(AttendanceStore);
  protected readonly checking = signal(false);
  protected readonly status = LEAVE;
  protected readonly form = viewChild.required(LeaveForm);
  private readonly dayDialog = viewChild.required<Dialog>('dayDialog');
  protected readonly name = monthName;
  protected readonly time = hours;
  protected readonly month = signal(localDay(new Date(), this.branch.branch()?.timezone ?? 'UTC').slice(0, 7));
  protected readonly data = resource({ params: () => (this.check.now() ? this.month() : undefined), loader: ({ params }) => this.api.mine(params) });
  protected readonly slips = resource({ params: () => this.clinic.has('payroll') || undefined, loader: () => this.api.payslips() });
  protected readonly off = computed(() => { const off = this.data.hasValue() ? this.data.value().work.off : []; return WEEKDAYS.filter((w) => off.includes(w.n)).map((w) => w.long).join(', '); });
  protected readonly cameToday = computed(() => this.data.hasValue() && this.data.value().shifts.some((s) => s.day === this.data.value()?.today));
  protected readonly picked = signal<TeamDay | null>(null);
  protected readonly shifts = computed(() => (this.data.hasValue() ? this.data.value().shifts.filter((s) => s.day === this.picked()?.day) : []));
  protected readonly busy = signal(false);

  constructor() {
    let before = this.check.now();
    effect(() => { // also when the button in the header was used
      const now = this.check.now();
      if (before && now && before.may !== now.may) this.data.reload();
      before = now;
    });
  }
  protected move = (n: number) => this.month.update((m) => addMonths(m, n));
  protected moveYear = (n: number) => this.month.update((m) => addMonths(m, 12 * n));
  protected checked(): void {
    this.checking.set(false);
    this.check.later();
  }
  protected show(d: TeamDay): void {
    this.picked.set(d);
    this.dayDialog().open();
  }
  protected async withdraw(l: Leave): Promise<void> {
    this.busy.set(true);
    await this.api.withdrawLeave(l.id).then(() => this.notices.saved(), this.notices.failed);
    this.busy.set(false);
    this.data.reload();
  }
}
