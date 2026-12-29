import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, resource, signal, viewChild } from '@angular/core';
import type { Leave, LeaveList } from '@rivecore/contracts';
import { localDay } from '@rivecore/domain';
import { Alert, Avatar, Dialog, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { injectSaved, orNull } from '../forms';
import { onLiveChange } from '../live';
import { TeamApi } from '../team-api';
import { LeaveForm } from './leave-form';
import { StepPicker } from './step-picker';
import { LEAVE } from './team-text';

type Answer = 'approve' | 'refuse' | 'cancel';

/** Requests to answer, then the leave of the year (LV-2 to LV-5). */
@Component({
  selector: 'rc-team-leave',
  imports: [Alert, Avatar, BranchPicker, DayPipe, Dialog, Field, Icon, InputDirective, LeaveForm, LoadState, Pager, StepPicker, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.team.leaves' | t }}</h1><div class="rc-row"><rc-branch-picker /><rc-step-picker [text]="'' + year()" (step)="year.set(year() + $event)" />
      @if (!clinic.readOnly()) {<button type="button" class="rc-btn rc-btn-primary" [disabled]="!data.value()?.people?.length" (click)="form().open()"><rc-icon name="plus" />{{ 'staff.team.leave.add' | t }}</button>}</div></div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      <section class="rc-stack" aria-labelledby="asked"><h2 id="asked">{{ 'staff.team.leave.toAnswer' | t }}</h2>
        <ul class="asked">@for (l of asked.rows(); track l.id) {<li class="rc-card rc-stack">
          <div class="who"><rc-avatar [name]="l.name" /><div><h3>{{ l.name }}</h3><p>{{ l.type }}, {{ 'staff.team.leave.count' | t: { n: l.days } }}</p></div></div>
          <p><strong>{{ l.firstDay | day }}@if (l.lastDay !== l.firstDay) { – {{ l.lastDay | day }}}</strong></p>
          @if (l.note) {<p>{{ l.note }}</p>}
          @if (l.appointments) {<rc-alert kind="warning">{{ 'staff.team.leave.booked' | t: { n: l.appointments } }}</rc-alert>}
          @if (l.alsoAway.length) {<p class="rc-muted">{{ 'staff.team.leave.alsoAway' | t: { names: l.alsoAway.join(', ') } }}</p>}
          @if (l.left !== null) {<p class="rc-muted">{{ 'staff.team.leave.leftAfter' | t: { n: l.left } }}</p>}
          @if (!clinic.readOnly() && (l.userId !== me() || clinic.isOwner())) {<div class="rc-row"><button type="button" class="rc-btn rc-btn-primary" [disabled]="busy()" [attr.aria-label]="('staff.team.leave.approve' | t) + ': ' + l.name" (click)="answer(l, 'approve', '')">{{ 'staff.team.leave.approve' | t }}</button>
            <button type="button" class="rc-btn" [disabled]="busy()" [attr.aria-label]="('staff.team.leave.refuse' | t) + ': ' + l.name" (click)="ask(l, 'refuse')">{{ 'staff.team.leave.refuse' | t }}</button></div>} @else {<p class="rc-muted">{{ 'staff.team.leave.own' | t }}</p>}</li>} @empty {<li class="rc-muted">{{ 'staff.team.leave.allAnswered' | t }}</li>}</ul><rc-pager [of]="asked" /></section>
      <section class="rc-stack" aria-labelledby="year"><h2 id="year">{{ 'staff.team.leave.inYear' | t: { year: year() } }}</h2>
        <div class="rc-table-wrap" tabindex="0" role="region" aria-labelledby="year"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.team.person' | t }}</th><th scope="col">{{ 'staff.team.leave.kind' | t }}</th><th scope="col">{{ 'staff.team.leave.when' | t }}</th><th scope="col" class="rc-num">{{ 'staff.team.days' | t }}</th><th scope="col">{{ 'staff.field.status' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
          <tbody>@for (l of pages.rows(); track l.id) {<tr><th scope="row">{{ l.name }}</th><td>{{ l.type }}</td><td>{{ l.firstDay | day }}@if (l.lastDay !== l.firstDay) { – {{ l.lastDay | day }}}</td><td class="rc-num">{{ l.days }}</td>
            <td><span class="rc-badge" [class]="status[l.status].badge"><rc-icon [name]="status[l.status].icon" />{{ status[l.status].label | t }}</span>@if (l.by) {<br /><span class="rc-muted">{{ l.by }}@if (l.answer) {: {{ l.answer }}}</span>}</td>
            <td>@if (l.status === 'approved' && !clinic.readOnly()) {<button type="button" class="rc-btn" [disabled]="busy()" [attr.aria-label]="('staff.team.leave.cancel' | t) + ': ' + l.name + ', ' + (l.firstDay | day)" (click)="ask(l, 'cancel')">{{ 'staff.team.leave.cancel' | t }}</button>}</td></tr>} @empty {<tr><td colspan="6">{{ 'staff.team.leave.none' | t }}</td></tr>}</tbody></table></div><rc-pager [of]="pages" /></section>
      <rc-leave-form [people]="d.people" (saved)="data.reload()" />
    }
    <rc-dialog #why [heading]="(way() === 'refuse' ? 'staff.team.leave.refuse' : 'staff.team.leave.cancel') | t">
      <p>{{ one()?.name }}, {{ one()?.type }}</p>
      <rc-field [label]="'staff.team.leave.word' | t"><input #word rcInput maxlength="300" autocomplete="off" /></rc-field>
      <button rcDialogActions type="button" class="rc-btn" (click)="why.close()">{{ 'staff.back' | t }}</button>
      <button rcDialogActions type="button" class="rc-btn rc-btn-danger" [disabled]="busy()" (click)="answer(one()!, way(), word.value); word.value = ''">{{ (way() === 'refuse' ? 'staff.team.leave.refuse' : 'staff.team.leave.cancel') | t }}</button>
    </rc-dialog>
  `,
  styles: `.rc-page-head { margin: 0; } h2 { font-size: 1.125rem; } h3 { font-size: var(--rc-text-md); } .asked { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr)); gap: var(--rc-space-3); margin: 0; padding: 0; list-style: none; } .who { display: flex; align-items: center; gap: var(--rc-space-3); }`,
})
export default class TeamLeavePage {
  private readonly api = inject(TeamApi);
  private readonly notices = injectSaved();
  private readonly branch = inject(BranchStore);
  protected readonly clinic = inject(ClinicStore);
  protected readonly status = LEAVE;
  protected readonly form = viewChild.required(LeaveForm);
  private readonly dialog = viewChild.required<Dialog>('why');
  protected readonly me = computed(() => this.clinic.clinic()?.user.id);
  protected readonly year = linkedSignal(() => Number(localDay(new Date(), this.branch.branch()?.timezone ?? 'UTC').slice(0, 4)));
  protected readonly data = resource<LeaveList, { branch: string; year: number } | undefined>({ params: () => { const branch = this.branch.id(); return branch ? { branch, year: this.year() } : undefined; }, loader: ({ params: p }) => this.api.leave(p.branch, p.year) });
  protected readonly pages = listPages(() => (this.data.hasValue() ? this.data.value().leaves : []));
  protected readonly asked = listPages(() => (this.data.hasValue() ? this.data.value().asked : []));
  protected readonly one = signal<Leave | null>(null);
  protected readonly way = signal<Answer>('refuse');
  protected readonly busy = signal(false);

  constructor() {
    onLiveChange(this.branch.id, ['attendance.changed'], () => this.data.reload());
  }
  protected ask(l: Leave, way: Answer): void {
    this.one.set(l);
    this.way.set(way);
    this.dialog().open();
  }
  protected async answer(l: Leave, answer: Answer, note: string): Promise<void> {
    this.busy.set(true);
    await this.api.answerLeave(l.id, { version: l.version, answer, note: orNull(note) }).then(() => this.notices.saved(), this.notices.failed);
    this.busy.set(false);
    this.dialog().close();
    this.data.reload();
  }
}
