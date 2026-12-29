import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, resource, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { TeamToday } from '@rivecore/contracts';
import { localDay } from '@rivecore/domain';
import { Alert, Avatar, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, Pager, Stat } from '@rivecore/ui';
import { listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { onLiveChange } from '../live';
import { TeamApi } from '../team-api';
import { DayFacts } from './day-facts';
import { ShiftCard } from './shift-card';
import { ShiftForm } from './shift-form';

type Person = TeamToday['people'][number];

/** Who is here on one day (AT-6). Changes by itself when somebody checks in. */
@Component({
  selector: 'rc-team-day',
  imports: [Alert, Avatar, BranchPicker, DayFacts, DayPipe, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, Pager, RouterLink, ShiftCard, ShiftForm, Stat, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><div><h1 class="rc-page-title">{{ 'staff.team.today' | t }}</h1><p class="rc-muted">{{ day() | day: 'long' }}</p></div>
      <div class="rc-row"><rc-branch-picker /><rc-field [label]="'staff.team.dayName' | t"><input #a rcInput type="date" [max]="today()" [value]="day()" (change)="a.value && day.set(a.value)" /></rc-field></div></div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      @if (d.asked) {<rc-alert kind="info">{{ 'staff.team.leave.waiting' | t: { n: d.asked } }}&ngsp;<a routerLink="/team/leave">{{ 'staff.team.leave.answer' | t }}</a></rc-alert>}
      <ul class="rc-stats">@for (c of counts(); track c.label) {<li><rc-stat [icon]="c.icon" [tone]="c.n ? c.tone : 'plain'" [value]="c.n" [label]="c.label | t" /></li>}</ul>
      @if (d.people.length) {
        <ul class="people">@for (p of pages.rows(); track p.id) {
          <li class="rc-card"><rc-avatar [name]="p.name" /><div class="who"><h2>{{ p.name }}</h2><rc-day-facts [day]="p" /></div>
            <button type="button" class="rc-btn" [attr.aria-label]="'staff.openLabel' | t: { name: p.name }" (click)="show(p)">{{ 'staff.open' | t }}</button></li>
        }</ul><rc-pager [of]="pages" />
      } @else {<rc-empty-state icon="badge" [heading]="'staff.team.nobody' | t" [text]="'staff.team.nobodyText' | t"><a class="rc-btn rc-btn-primary" routerLink="/team/people">{{ 'staff.team.people' | t }}</a></rc-empty-state>}
    }
    <rc-dialog #one [heading]="open()?.name ?? ''" [wide]="true" (closed)="id.set('')">
      @if (open(); as p) {
        <div class="rc-stack"><rc-day-facts [day]="p" />
          @for (s of p.shifts; track s.id) {<rc-shift-card [shift]="s">@if (!clinic.readOnly()) {<div><button type="button" class="rc-btn" (click)="form().open(p, s.day, s)">{{ 'staff.team.correct' | t }}</button></div>}</rc-shift-card>} @empty {<p class="rc-muted">{{ 'staff.team.noShift' | t }}</p>}
          @if (!clinic.readOnly()) {<div><button type="button" class="rc-btn" (click)="form().open(p, day(), null)"><rc-icon name="plus" />{{ 'staff.team.addShift' | t }}</button></div>}</div>
      }
      @if (open(); as p) {<a rcDialogActions class="rc-btn" [routerLink]="['/team/people', p.id]" (click)="one.close()">{{ 'staff.team.wholeMonth' | t }}</a>}
      <button rcDialogActions type="button" class="rc-btn" (click)="one.close()">{{ 'staff.close' | t }}</button>
    </rc-dialog>
    <rc-shift-form (saved)="data.reload()" />
  `,
  styles: `
    .rc-page-head { margin: 0; } .rc-page-head .rc-row { align-items: end; }
    .people { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 24rem), 1fr)); gap: var(--rc-space-3); margin: 0; padding: 0; list-style: none; } .people li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-3); padding: var(--rc-space-4); } .who { display: grid; flex: 1 1 10rem; gap: var(--rc-space-1); } h2 { font-size: var(--rc-text-md); }
  `,
})
export default class TeamDayPage {
  private readonly api = inject(TeamApi);
  private readonly branch = inject(BranchStore);
  protected readonly clinic = inject(ClinicStore);
  protected readonly form = viewChild.required(ShiftForm);
  private readonly dialog = viewChild.required<Dialog>('one');
  protected readonly today = computed(() => localDay(new Date(), this.branch.branch()?.timezone ?? 'UTC'));
  protected readonly day = linkedSignal(() => this.today());
  protected readonly data = resource({ params: () => { const branch = this.branch.id(); return branch ? { branch, day: this.day() } : undefined; }, loader: ({ params: p }) => this.api.day(p.branch, p.day) });
  protected readonly pages = listPages(() => (this.data.hasValue() ? this.data.value().people : []));
  protected readonly id = signal('');
  protected readonly open = computed(() => (this.data.hasValue() ? this.data.value().people.find((p) => p.id === this.id()) : undefined));
  protected readonly counts = computed(() => {
    const all = this.data.hasValue() ? this.data.value().people : [], n = (test: (p: Person) => boolean) => all.filter(test).length;
    return [
      { label: 'staff.team.hereNow', icon: 'badge', tone: 'success', n: n((p) => p.open) }, { label: 'staff.team.checkedOut', icon: 'check', tone: 'brand', n: n((p) => !!p.in && !p.open) }, { label: 'staff.team.day.waiting', icon: 'clock', tone: 'warning', n: n((p) => p.status === 'waiting') },
      { label: 'staff.team.cameLate', icon: 'alert', tone: 'warning', n: n((p) => p.late > 0) }, { label: 'staff.team.day.leave', icon: 'signOut', tone: 'info', n: n((p) => !!p.leave) }, { label: 'staff.team.day.absent', icon: 'close', tone: 'danger', n: n((p) => p.status === 'absent') },
    ] as const;
  });

  constructor() {
    onLiveChange(this.branch.id, ['attendance.changed'], () => this.data.reload());
  }
  protected show(p: Person): void {
    this.id.set(p.id);
    this.dialog().open();
  }
}
