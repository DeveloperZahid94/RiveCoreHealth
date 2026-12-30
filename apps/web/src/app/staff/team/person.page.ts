import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { LeaveBalance, TeamDay } from '@rivecore/contracts';
import { localDay } from '@rivecore/domain';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Stat, TabPage, TabPages, TableCards } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { TeamApi } from '../team-api';
import { DayDialog } from './day-dialog';
import { MonthCalendar } from './month-calendar';
import { ShiftCard } from './shift-card';
import { StepPicker } from './step-picker';
import { addMonths, hours, monthName } from './team-text';

/** One person's month, every check-in with its picture and place, and their days of leave. */
@Component({
  selector: 'rc-team-person',
  imports: [Alert, DayDialog, DayPipe, Dialog, Field, Icon, InputDirective, LoadState, MonthCalendar, ReactiveFormsModule, RouterLink, ShiftCard, Stat, StepPicker, TabPage, TableCards, TabPages, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><div class="rc-row"><a class="rc-btn rc-btn-icon" routerLink="/team/month" [attr.aria-label]="'staff.back' | t"><rc-icon name="back" /></a><h1 class="rc-page-title">{{ data.value()?.name }}</h1></div><rc-step-picker [text]="name(at())" (step)="move($event)" /></div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      <ul class="rc-stats">
        <li><rc-stat icon="check" tone="success" [value]="d.totals.worked + d.totals.extra" [label]="'staff.team.daysWorked' | t" /></li><li><rc-stat icon="clock" tone="brand" [value]="time(d.totals.minutes)" [label]="'staff.team.hours' | t" /></li>
        <li><rc-stat icon="signOut" tone="info" [value]="d.totals.leavePaid + d.totals.leaveUnpaid" [label]="'staff.team.daysLeave' | t" /></li><li><rc-stat icon="close" [tone]="d.totals.absent ? 'danger' : 'plain'" [value]="d.totals.absent" [label]="'staff.team.day.absent' | t" /></li>
      </ul>
      <rc-tabs [label]="d.name">
        <rc-tab-page key="calendar" [label]="'staff.team.calendar' | t">
          @if (!clinic.readOnly()) {<p class="rc-muted">{{ 'staff.team.tapDay' | t }}</p>}
          <rc-month-calendar [days]="d.days" [today]="d.today" (picked)="show($event)" />
        </rc-tab-page>
        <rc-tab-page key="checks" [label]="'staff.team.checks' | t" [count]="d.totals.missed">
          <div class="cards">@for (s of d.shifts; track s.id) {<rc-shift-card [shift]="s">@if (!clinic.readOnly()) {<div><button type="button" class="rc-btn" [attr.aria-label]="('staff.team.dayOpen' | t) + ': ' + (s.day | day)" (click)="pick(s.day)">{{ 'staff.team.dayOpen' | t }}</button></div>}</rc-shift-card>} @empty {<p class="rc-muted">{{ 'staff.team.noShift' | t }}</p>}</div>
        </rc-tab-page>
        <rc-tab-page key="leave" [label]="'staff.team.leave.balance' | t: { year: at().slice(0, 4) }">
          <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.team.leaves' | t"><table class="rc-table">
            <thead><tr><th scope="col">{{ 'staff.team.leave.kind' | t }}</th><th scope="col" class="rc-num">{{ 'staff.team.leave.allowed' | t }}</th><th scope="col" class="rc-num">{{ 'staff.team.leave.used' | t }}</th><th scope="col" class="rc-num">{{ 'staff.team.leave.rest' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
            <tbody>@for (b of d.balances; track b.typeId) {<tr><th scope="row">{{ b.name }}</th><td class="rc-num">{{ b.allowed ?? ('staff.team.leave.noLimit' | t) }}</td><td class="rc-num">{{ b.used }}</td><td class="rc-num">{{ b.left }}</td><td>@if (!clinic.readOnly()) {<button type="button" class="rc-btn" [attr.aria-label]="'staff.editLabel' | t: { name: b.name }" (click)="allow(b)">{{ 'staff.edit' | t }}</button>}</td></tr>}</tbody></table></div>
        </rc-tab-page>
      </rc-tabs>
    }
    <rc-day-dialog [person]="data.value()" [day]="picked()" [on]="on()" [all]="data.value()?.shifts ?? []" (changed)="data.reload()" />
    <rc-dialog #days [heading]="'staff.team.leave.allowance' | t: { name: kind()?.name ?? '', year: at().slice(0, 4) }">
      <form id="days-form" class="rc-stack" [formGroup]="daysForm" (ngSubmit)="saveDays(false)" novalidate>
        @if (daysState.summary()) {<rc-alert [requestId]="daysState.requestId()">{{ daysState.summary() }}</rc-alert>}
        <rc-field [label]="'staff.team.leave.allowed' | t" [error]="daysState.error('days')" [required]="true"><input rcInput type="number" min="0" max="366" step="0.5" formControlName="days" /></rc-field>
      </form>
      @if (kind()?.own) {<button rcDialogActions type="button" class="rc-btn" [disabled]="daysState.busy()" (click)="saveDays(true)">{{ 'staff.team.leave.asAll' | t }}</button>}
      <button rcDialogActions type="button" class="rc-btn" (click)="days.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="days-form" class="rc-btn rc-btn-primary" [disabled]="daysState.busy()" [attr.aria-busy]="daysState.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `.rc-page-head { margin: 0; } .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr)); align-items: start; gap: var(--rc-space-3); }`,
})
export default class TeamPersonPage {
  readonly id = input.required<string>();
  readonly month = input<string>();
  private readonly api = inject(TeamApi);
  private readonly notices = injectSaved();
  protected readonly clinic = inject(ClinicStore);
  private readonly dayDialog = viewChild.required(DayDialog);
  private readonly dialog = viewChild.required<Dialog>('days');
  protected readonly name = monthName;
  protected readonly time = hours;
  protected readonly at = linkedSignal(() => (/^\d{4}-\d{2}$/.test(this.month() ?? '') ? (this.month() as string) : localDay(new Date(), 'UTC').slice(0, 7)));
  protected readonly data = resource({ params: () => ({ id: this.id(), month: this.at() }), loader: ({ params: p }) => this.api.person(p.id, p.month) });
  protected move = (n: number) => this.at.update((m) => addMonths(m, n));
  protected readonly on = signal('');
  protected readonly picked = computed(() => (this.data.hasValue() ? this.data.value().days.find((d) => d.day === this.on()) : undefined));
  protected show(d: TeamDay): void {
    if (this.data.hasValue() && d.day <= this.data.value().today) this.pick(d.day);
  }
  protected pick(day: string): void {
    this.on.set(day);
    this.dayDialog().open();
  }

  protected readonly kind = linkedSignal<LeaveBalance | null>(() => null);
  protected readonly daysForm = inject(NonNullableFormBuilder).group({ days: [0, [Validators.required, Validators.min(0), Validators.max(366)]] });
  protected readonly daysState = new FormState(this.daysForm);
  protected readonly year = computed(() => Number(this.at().slice(0, 4)));
  protected allow(b: LeaveBalance): void {
    this.kind.set(b);
    this.daysForm.reset({ days: b.allowed ?? 0 });
    this.daysState.reset();
    this.dialog().open();
  }
  protected async saveDays(asAll: boolean): Promise<void> {
    const b = this.kind();
    if (!b || (await this.daysState.submit(() => this.api.setAllowance(this.id(), b.typeId, this.year(), asAll ? null : this.daysForm.getRawValue().days))) === undefined) return;
    this.dialog().close();
    this.notices.saved();
    this.data.reload();
  }
}
