import { ChangeDetectionStrategy, Component, computed, inject, resource, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { TeamList } from '@rivecore/contracts';
import { localDay } from '@rivecore/domain';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { injectSaved, toggle } from '../forms';
import { TeamApi } from '../team-api';
import { WEEKDAYS } from './team-text';

type Person = TeamList['people'][number];

/** Who checks in, when they work and which days they have off (AT-9). */
@Component({
  selector: 'rc-team-people',
  imports: [Alert, DayPipe, Dialog, Field, Icon, InputDirective, LoadState, Pager, ReactiveFormsModule, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><div><h1 class="rc-page-title">{{ 'staff.team.people' | t }}</h1><p class="rc-muted">{{ 'staff.team.peopleText' | t }}</p></div></div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.team.people' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.team.person' | t }}</th><th scope="col">{{ 'staff.team.checksIn' | t }}</th><th scope="col">{{ 'staff.branch' | t }}</th><th scope="col">{{ 'staff.team.workHours' | t }}</th><th scope="col">{{ 'staff.team.offDays' | t }}</th><th scope="col">{{ 'staff.team.since' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
        <tbody>@for (p of pages.rows(); track p.id) {<tr>
          <th scope="row">@if (p.work) {<a [routerLink]="['/team/people', p.id]">{{ p.name }}</a>} @else {{{ p.name }}}</th>
          <td>@if (p.work?.attendance) {<span class="rc-badge rc-badge-success"><rc-icon name="check" />{{ (p.work.again ? 'staff.team.often' : 'staff.team.onceADay') | t }}</span>} @else {<span class="rc-badge">{{ 'staff.team.no' | t }}</span>}</td>
          <td>{{ branch(p.work?.branchId) }}</td><td>@if (p.work; as w) {{{ w.from ?? data.value().settings.from }} – {{ w.to ?? data.value().settings.to }}}</td>
          <td>@if (p.work; as w) {{{ days(w.weeklyOff ?? data.value().settings.weeklyOff) }}}</td>
          <td class="rc-date">@if (p.work; as w) {{{ w.startedOn | day }}@if (w.endedOn) { – {{ w.endedOn | day }}}}</td>
          <td>@if (!clinic.readOnly()) {<button type="button" class="rc-btn" [attr.aria-label]="'staff.editLabel' | t: { name: p.name }" (click)="edit(p)">{{ 'staff.edit' | t }}</button>}</td></tr>}</tbody></table></div><rc-pager [of]="pages" />
    }
    <rc-dialog [heading]="person()?.name ?? ''">
      <form id="work-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <label class="rc-check"><input type="checkbox" formControlName="attendance" />{{ 'staff.team.mustCheck' | t }}</label>
        @if (value().attendance) {<label class="rc-check"><input type="checkbox" formControlName="again" />{{ 'staff.team.mayAgain' | t }}</label>}
        <div class="rc-fields">
          <rc-field [label]="'staff.branch' | t" [error]="state.error('branchId')" [required]="true"><select rcInput formControlName="branchId">@for (b of choices(); track b.id) {<option [value]="b.id">{{ b.name }}</option>}</select></rc-field>
          <rc-field [label]="'staff.team.firstDay' | t" [error]="state.error('startedOn')" [required]="true"><input rcInput type="date" formControlName="startedOn" /></rc-field>
          <rc-field [label]="'staff.team.lastDay' | t" [hint]="'staff.team.lastDayHint' | t" [error]="state.error('endedOn')"><input rcInput type="date" formControlName="endedOn" /></rc-field>
        </div>
        <label class="rc-check"><input type="checkbox" formControlName="ownHours" />{{ 'staff.team.ownHours' | t }}</label>
        @if (value().ownHours) {<div class="rc-fields">
          <rc-field [label]="'staff.team.from' | t" [error]="state.error('from')" [required]="true"><input rcInput type="time" formControlName="from" /></rc-field>
          <rc-field [label]="'staff.team.to' | t" [error]="state.error('to')" [required]="true"><input rcInput type="time" formControlName="to" /></rc-field></div>}
        <label class="rc-check"><input type="checkbox" formControlName="ownOff" />{{ 'staff.team.ownOff' | t }}</label>
        @if (value().ownOff) {<fieldset class="rc-group"><legend>{{ 'staff.team.offDays' | t }}</legend>@for (w of weekdays; track w.n) {<label class="rc-check"><input type="checkbox" [checked]="form.controls.off.value.includes(w.n)" (change)="toggle(form.controls.off, w.n, $any($event.target).checked)" />{{ w.long }}</label>}</fieldset>}
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="work-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `.rc-page-head { margin: 0; }`,
})
export default class TeamPeoplePage {
  private readonly api = inject(TeamApi);
  private readonly notices = injectSaved();
  private readonly branches = inject(BranchStore);
  protected readonly clinic = inject(ClinicStore);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly toggle = toggle;
  protected readonly weekdays = WEEKDAYS;
  protected readonly data = resource({ loader: () => this.api.team() });
  protected readonly pages = listPages(() => (this.data.hasValue() ? this.data.value().people : []));
  protected readonly person = signal<Person | null>(null);
  /** Where this person works; everybody else only in the branches of whoever is asking. */
  protected readonly choices = computed(() => { const own = this.person()?.branchIds ?? [], all = this.branches.all(), some = all.filter((b) => own.includes(b.id)); return some.length ? some : all; });
  protected readonly form = inject(NonNullableFormBuilder).group({
    attendance: [true], again: [true], branchId: ['', Validators.required], startedOn: ['', Validators.required], endedOn: [''], ownHours: [false], from: [''], to: [''], ownOff: [false], off: [[] as number[]],
  });
  protected readonly state = new FormState(this.form);
  protected readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  protected branch = (id?: string) => this.branches.all().find((b) => b.id === id)?.name ?? '';
  protected days = (off: readonly number[]) => WEEKDAYS.filter((w) => off.includes(w.n)).map((w) => w.short).join(', ');

  protected edit(p: Person): void {
    const w = p.work, s = this.data.value()?.settings;
    this.person.set(p);
    this.form.reset({
      attendance: w?.attendance ?? true, again: w?.again ?? true, branchId: w?.branchId ?? this.choices()[0]?.id ?? '', startedOn: w?.startedOn ?? localDay(new Date(), this.branches.branch()?.timezone ?? 'UTC'), endedOn: w?.endedOn ?? '',
      ownHours: !!w?.from, from: w?.from ?? s?.from ?? '', to: w?.to ?? s?.to ?? '', ownOff: !!w?.weeklyOff, off: w?.weeklyOff ?? s?.weeklyOff ?? [],
    });
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const p = this.person(), v = this.form.getRawValue();
    if (!p || (await this.state.submit(() => this.api.savePerson(p.id, {
      version: p.work?.version ?? null, attendance: v.attendance, again: v.again, branchId: v.branchId, startedOn: v.startedOn, endedOn: v.endedOn || null,
      from: v.ownHours ? v.from : null, to: v.ownHours ? v.to : null, weeklyOff: v.ownOff ? v.off : null,
    }))) === undefined) return;
    this.dialog().close();
    this.notices.saved();
    this.data.reload();
  }
}
