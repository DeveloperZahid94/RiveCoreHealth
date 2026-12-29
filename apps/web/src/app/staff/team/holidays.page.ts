import { ChangeDetectionStrategy, Component, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Holiday } from '@rivecore/contracts';
import { Alert, Dialog, EmptyState, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { injectSaved, toggle } from '../forms';
import { TeamApi } from '../team-api';
import { StepPicker } from './step-picker';

/** Days when branches are closed: nobody has to come, and nobody can book (LV-6). The same list as in the opening hours. */
@Component({
  selector: 'rc-team-holidays',
  imports: [Alert, DayPipe, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, StepPicker, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.team.holidays' | t }}</h1><div class="rc-row"><rc-step-picker [text]="'' + year()" (step)="year.set(year() + $event)" />@if (!clinic.readOnly()) {<button type="button" class="rc-btn rc-btn-primary" (click)="edit(null)"><rc-icon name="plus" />{{ 'staff.team.addHoliday' | t }}</button>}</div></div>
    <p class="rc-muted">{{ 'staff.team.holidaysText' | t }}</p>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @if (data.value().length) {
        <ul>@for (h of data.value(); track h.day + h.name) {<li class="rc-card"><span class="date" aria-hidden="true"><strong>{{ +h.day.slice(8) }}</strong>{{ month(h.day) }}</span><div><h2>{{ h.name }}</h2><p class="rc-muted">{{ h.day | day: 'long' }}@if (h.branchIds.length < branches.all().length) {<br />{{ names(h) }}}</p></div>
          @if (!clinic.readOnly()) {<button type="button" class="rc-btn" [attr.aria-label]="'staff.editLabel' | t: { name: h.name }" (click)="edit(h)">{{ 'staff.edit' | t }}</button>}</li>}</ul>
      } @else {<rc-empty-state icon="calendar" [heading]="'staff.team.noHoliday' | t" [text]="'staff.team.noHolidayText' | t" />}
    }
    <rc-dialog [heading]="(editing() ? 'staff.team.editHoliday' : 'staff.team.addHoliday') | t">
      <form id="holiday-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save(false)" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        @if (editing(); as h) {<p>{{ h.day | day: 'long' }}</p>} @else {<rc-field [label]="'staff.team.dayName' | t" [error]="state.error('day')" [required]="true"><input rcInput type="date" formControlName="day" /></rc-field>}
        <rc-field [label]="'staff.field.name' | t" [error]="state.error('name')" [required]="true"><input rcInput maxlength="120" formControlName="name" autocomplete="off" /></rc-field>
        @if (branches.all().length > 1) {<fieldset class="rc-group"><legend>{{ 'staff.team.closedBranches' | t }}</legend>@for (b of branches.all(); track b.id) {<label class="rc-check"><input type="checkbox" [checked]="form.controls.branchIds.value.includes(b.id)" (change)="toggle(form.controls.branchIds, b.id, $any($event.target).checked)" />{{ b.name }}</label>}</fieldset>}
      </form>
      @if (editing()) {<button rcDialogActions type="button" class="rc-btn rc-btn-danger" [disabled]="state.busy()" (click)="save(true)">{{ 'staff.team.removeHoliday' | t }}</button>}
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="holiday-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `
    .rc-page-head { margin: 0; } ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 24rem), 1fr)); gap: var(--rc-space-3); margin: 0; padding: 0; list-style: none; } li { display: flex; align-items: center; gap: var(--rc-space-4); padding: var(--rc-space-4); } li div { flex: 1; } h2 { font-size: var(--rc-text-md); }
    .date { display: grid; justify-items: center; min-inline-size: 3.25rem; padding: var(--rc-space-2); border-radius: var(--rc-radius); background: var(--rc-brand-soft); color: var(--rc-brand-strong); font-size: var(--rc-text-xs); font-weight: 600; } .date strong { font-size: var(--rc-text-lg); line-height: 1.1; }
  `,
})
export default class HolidaysPage {
  private readonly api = inject(TeamApi);
  private readonly notices = injectSaved();
  protected readonly clinic = inject(ClinicStore);
  protected readonly branches = inject(BranchStore);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly toggle = toggle;
  protected readonly year = signal(new Date().getFullYear());
  protected readonly data = resource({ params: () => this.year(), loader: ({ params }) => this.api.holidays(params) });
  protected readonly editing = signal<Holiday | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({ day: ['', Validators.required], name: ['', Validators.required], branchIds: [[] as string[]] });
  protected readonly state = new FormState(this.form);
  protected month = (day: string) => new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  protected names = (h: Holiday) => this.branches.all().filter((b) => h.branchIds.includes(b.id)).map((b) => b.name).join(', ');

  protected edit(h: Holiday | null): void {
    this.editing.set(h);
    this.form.reset({ day: h?.day ?? '', name: h?.name ?? '', branchIds: h?.branchIds ?? this.branches.all().map((b) => b.id) });
    this.state.reset();
    this.dialog().open();
  }
  protected async save(remove: boolean): Promise<void> {
    const v = this.form.getRawValue();
    if ((await this.state.submit(() => this.api.setHoliday(v.day, v.name, remove ? [] : v.branchIds))) === undefined) return;
    this.dialog().close();
    this.notices.saved();
    this.data.reload();
  }
}
