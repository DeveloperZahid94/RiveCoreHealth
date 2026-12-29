import { ChangeDetectionStrategy, Component, computed, effect, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { TeamList } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, TableCards, TabPage, TabPages } from '@rivecore/ui';
import { FormState, I18n, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { findPlace } from '../attendance/place';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { injectSaved, refill, toggle } from '../forms';
import { TeamApi } from '../team-api';
import { WEEKDAYS } from './team-text';

type LeaveType = TeamList['types'][number];
type Spot = TeamList['places'][number];

/** The rules of the clinic: what a check-in asks for, working hours, where the branches are, kinds of leave (AT-10, LV-7). */
@Component({
  selector: 'rc-team-rules',
  imports: [Alert, Dialog, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, TableCards, TabPage, TabPages, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.team.rules' | t }}</h1></div>
    <rc-load-state [of]="settings" /><rc-load-state [of]="data" />
    <rc-tabs [label]="'staff.team.rules' | t">
      <rc-tab-page key="check" [label]="'staff.team.tabCheck' | t">
        <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
          @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
          <fieldset class="rc-group"><legend>{{ 'staff.team.checkAsks' | t }}</legend>
            <label class="rc-check"><input type="checkbox" formControlName="selfie" />{{ 'staff.team.rule.selfie' | t }}</label><label class="rc-check"><input type="checkbox" formControlName="location" />{{ 'staff.team.rule.location' | t }}</label><label class="rc-check"><input type="checkbox" formControlName="ask" />{{ 'staff.team.rule.ask' | t }}</label></fieldset>
          <rc-field [label]="'staff.team.rule.keepDays' | t" [hint]="'staff.team.rule.keepHint' | t" [error]="state.error('keepDays')" [required]="true"><input rcInput type="number" min="7" max="730" formControlName="keepDays" /></rc-field>
          <fieldset class="rc-group"><legend>{{ 'staff.team.offDays' | t }}</legend><div class="week">@for (w of weekdays; track w.n) {<label class="rc-check"><input type="checkbox" [checked]="off().includes(w.n)" (change)="toggle(form.controls.weeklyOff, w.n, $any($event.target).checked); off.set(form.controls.weeklyOff.value)" />{{ w.long }}</label>}</div></fieldset>
          <div class="rc-fields">
            <rc-field [label]="'staff.team.from' | t" [error]="state.error('from')" [required]="true"><input rcInput type="time" formControlName="from" /></rc-field><rc-field [label]="'staff.team.to' | t" [error]="state.error('to')" [required]="true"><input rcInput type="time" formControlName="to" /></rc-field>
            <rc-field [label]="'staff.team.rule.late' | t" [error]="state.error('lateMinutes')" [required]="true"><input rcInput type="number" min="0" max="240" formControlName="lateMinutes" /></rc-field>
            <rc-field [label]="'staff.team.rule.half' | t" [error]="state.error('halfBelow')" [required]="true"><input rcInput type="number" min="0" max="12" step="0.5" formControlName="halfBelow" /></rc-field>
            <rc-field [label]="'staff.team.rule.overtime' | t" [error]="state.error('overtimeAfter')" [required]="true"><input rcInput type="number" min="1" max="24" step="0.5" formControlName="overtimeAfter" /></rc-field>
            @if (clinic.has('payroll')) {<rc-field [label]="'staff.team.rule.dayRate' | t" [hint]="'staff.team.rule.dayRateHint' | t"><select rcInput formControlName="dayRate"><option value="working">{{ 'staff.team.rule.working' | t }}</option><option value="calendar">{{ 'staff.team.rule.allDays' | t }}</option></select></rc-field>}
          </div>
          <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy() || clinic.readOnly()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button></div>
        </form>
      </rc-tab-page>
      <rc-tab-page key="places" [label]="'staff.team.tabPlaces' | t"><p class="rc-muted">{{ 'staff.team.placesText' | t }}</p>
        <ul class="places">@for (p of data.value()?.places; track p.branchId) {<li class="rc-card"><rc-icon name="pin" /><div><h2>{{ p.branch }}</h2><p class="rc-muted">@if (p.lat !== null) {{{ 'staff.team.placeIs' | t: { lat: p.lat, lng: p.lng ?? 0, m: p.radius ?? 0 } }}} @else {{{ 'staff.team.noPlaceSet' | t }}}</p></div>@if (!clinic.readOnly()) {<button type="button" class="rc-btn" [attr.aria-label]="'staff.editLabel' | t: { name: p.branch }" (click)="editPlace(p)">{{ 'staff.edit' | t }}</button>}</li>}</ul>
      </rc-tab-page>
      <rc-tab-page key="leave" [label]="'staff.team.tabLeave' | t">
        <div class="rc-card-head"><p class="rc-muted">{{ 'staff.team.typesText' | t }}</p>@if (!clinic.readOnly()) {<button type="button" class="rc-btn rc-btn-primary" (click)="editType(null)"><rc-icon name="plus" />{{ 'staff.team.addType' | t }}</button>}</div>
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.team.tabLeave' | t"><table class="rc-table"><thead><tr><th scope="col">{{ 'staff.team.leave.kind' | t }}</th><th scope="col">{{ 'staff.team.paid' | t }}</th><th scope="col" class="rc-num">{{ 'staff.team.perYear' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
          <tbody>@for (t of data.value()?.types; track t.id) {<tr><th scope="row">{{ t.name }}</th><td>{{ (t.paid ? 'staff.team.yes' : 'staff.team.no') | t }}</td><td class="rc-num">{{ t.daysPerYear ?? ('staff.team.leave.noLimit' | t) }}</td><td>@if (!clinic.readOnly()) {<button type="button" class="rc-btn" [attr.aria-label]="'staff.editLabel' | t: { name: t.name }" (click)="editType(t)">{{ 'staff.edit' | t }}</button>}</td></tr>}</tbody></table></div>
      </rc-tab-page>
    </rc-tabs>
    <rc-dialog #placeDialog [heading]="spot()?.branch ?? ''">
      <form id="place-form" class="rc-stack" [formGroup]="placeForm" (ngSubmit)="savePlace(false)" novalidate>
        @if (placeState.summary()) {<rc-alert [requestId]="placeState.requestId()">{{ placeState.summary() }}</rc-alert>}
        <div><button type="button" class="rc-btn" [disabled]="finding()" [attr.aria-busy]="finding()" (click)="here()"><rc-icon name="pin" />{{ 'staff.team.useHere' | t }}</button></div><p class="rc-muted" role="status">{{ found() }}</p>
        <div class="rc-fields"><rc-field [label]="'staff.team.lat' | t" [error]="placeState.error('lat')" [required]="true"><input rcInput inputmode="decimal" formControlName="lat" autocomplete="off" /></rc-field><rc-field [label]="'staff.team.lng' | t" [error]="placeState.error('lng')" [required]="true"><input rcInput inputmode="decimal" formControlName="lng" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.team.radius' | t" [error]="placeState.error('radius')" [required]="true"><input rcInput type="number" min="50" max="5000" formControlName="radius" /></rc-field></div></form>
      @if (spot()?.lat !== null) {<button rcDialogActions type="button" class="rc-btn rc-btn-danger" [disabled]="placeState.busy()" (click)="savePlace(true)">{{ 'staff.team.removePlace' | t }}</button>}
      <button rcDialogActions type="button" class="rc-btn" (click)="placeDialog.close()">{{ 'staff.cancel' | t }}</button><button rcDialogActions type="submit" form="place-form" class="rc-btn rc-btn-primary" [disabled]="placeState.busy()">{{ 'staff.save' | t }}</button></rc-dialog>
    <rc-dialog #typeDialog [heading]="kind()?.name ?? ('staff.team.addType' | t)">
      <form id="type-form" class="rc-stack" [formGroup]="typeForm" (ngSubmit)="saveType(false)" novalidate>
        @if (typeState.summary()) {<rc-alert [requestId]="typeState.requestId()">{{ typeState.summary() }}</rc-alert>}
        <rc-field [label]="'staff.field.name' | t" [error]="typeState.error('name')" [required]="true"><input rcInput maxlength="60" formControlName="name" autocomplete="off" /></rc-field>
        <rc-field [label]="'staff.team.perYear' | t" [hint]="'staff.team.perYearHint' | t" [error]="typeState.error('daysPerYear')"><input rcInput type="number" min="0" max="366" step="0.5" formControlName="daysPerYear" /></rc-field>
        <label class="rc-check"><input type="checkbox" formControlName="paid" />{{ 'staff.team.paidLeave' | t }}</label></form>
      @if (kind()) {<button rcDialogActions type="button" class="rc-btn rc-btn-danger" [disabled]="typeState.busy()" (click)="saveType(true)">{{ 'staff.team.removeType' | t }}</button>}
      <button rcDialogActions type="button" class="rc-btn" (click)="typeDialog.close()">{{ 'staff.cancel' | t }}</button><button rcDialogActions type="submit" form="type-form" class="rc-btn rc-btn-primary" [disabled]="typeState.busy()">{{ 'staff.save' | t }}</button></rc-dialog>
  `,
  styles: `.rc-page-head { margin: 0; } .week { display: flex; flex-wrap: wrap; gap: 0 var(--rc-space-6); } .places { display: grid; gap: var(--rc-space-3); margin: var(--rc-space-3) 0; padding: 0; list-style: none; } .places li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-3); padding: var(--rc-space-4); } .places div { flex: 1 1 14rem; } h2 { font-size: var(--rc-text-md); }`,
})
export default class TeamRulesPage {
  private readonly api = inject(TeamApi);
  private readonly clinicApi = inject(ClinicApi);
  private readonly i18n = inject(I18n);
  private readonly notices = injectSaved();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly clinic = inject(ClinicStore);
  protected readonly weekdays = WEEKDAYS;
  protected readonly toggle = toggle;
  protected readonly data = resource({ loader: () => this.api.team() });
  protected readonly settings = resource({ loader: () => this.clinicApi.settings() });
  protected readonly off = signal<number[]>([]);
  protected readonly form = this.fb.group({
    selfie: [true], location: [true], ask: [true], keepDays: [90, [Validators.required, Validators.min(7), Validators.max(730)]], weeklyOff: [[] as number[]], from: ['', Validators.required], to: ['', Validators.required],
    lateMinutes: [10, [Validators.required, Validators.min(0), Validators.max(240)]], halfBelow: [4, [Validators.required, Validators.min(0), Validators.max(12)]], overtimeAfter: [9, [Validators.required, Validators.min(1), Validators.max(24)]], dayRate: ['working' as 'working' | 'calendar'],
  });
  protected readonly state = new FormState(this.form);

  constructor() {
    protectUnsaved(() => this.form.dirty);
    effect(() => {
      if (!this.settings.hasValue()) return;
      refill(this.form, this.settings.value().attendance);
      this.off.set(this.form.controls.weeklyOff.value);
    });
  }
  protected async save(): Promise<void> {
    const s = this.settings.value();
    if (!s || !(await this.state.submit(() => this.clinicApi.saveSettings('attendance', s.version, this.form.getRawValue())))) return;
    this.form.markAsPristine();
    this.notices.saved();
    this.settings.reload();
    this.data.reload();
  }

  private readonly placeDialog = viewChild.required<Dialog>('placeDialog');
  protected readonly spot = signal<Spot | null>(null);
  protected readonly finding = signal(false);
  protected readonly found = signal('');
  protected readonly placeForm = this.fb.group({ lat: ['', [Validators.required, Validators.pattern(/^-?\d{1,2}(\.\d+)?$/)]], lng: ['', [Validators.required, Validators.pattern(/^-?\d{1,3}(\.\d+)?$/)]], radius: [200, [Validators.required, Validators.min(50), Validators.max(5000)]] });
  protected readonly placeState = new FormState(this.placeForm);
  protected editPlace(p: Spot): void {
    this.spot.set(p);
    this.found.set('');
    this.placeForm.reset({ lat: String(p.lat ?? ''), lng: String(p.lng ?? ''), radius: p.radius ?? 200 });
    this.placeState.reset();
    this.placeDialog().open();
  }
  protected async here(): Promise<void> {
    this.finding.set(true);
    const p = await findPlace();
    this.finding.set(false);
    if (p) this.placeForm.patchValue({ lat: String(p.lat), lng: String(p.lng) });
    this.found.set(p ? this.i18n.t('staff.check.placeFound', { m: p.accuracy }) : this.i18n.t('staff.check.noPlace'));
  }
  protected async savePlace(remove: boolean): Promise<void> {
    const p = this.spot(), v = this.placeForm.getRawValue();
    if (!p) return;
    if (remove) await this.api.setPlace(p.branchId, null).then(() => this.finish(this.placeDialog()), this.notices.failed);
    else if ((await this.placeState.submit(() => this.api.setPlace(p.branchId, { lat: Number(v.lat), lng: Number(v.lng), radius: v.radius }))) !== undefined) this.finish(this.placeDialog());
  }

  private readonly typeDialog = viewChild.required<Dialog>('typeDialog');
  protected readonly kind = signal<LeaveType | null>(null);
  protected readonly typeForm = this.fb.group({ name: ['', Validators.required], daysPerYear: [null as number | null, [Validators.min(0), Validators.max(366)]], paid: [true] });
  protected readonly typeState = new FormState(this.typeForm);
  protected editType(t: LeaveType | null): void {
    this.kind.set(t);
    this.typeForm.reset({ name: t?.name ?? '', daysPerYear: t?.daysPerYear ?? null, paid: t?.paid ?? true });
    this.typeState.reset();
    this.typeDialog().open();
  }
  protected async saveType(archived: boolean): Promise<void> {
    const t = this.kind();
    if ((await this.typeState.submit(() => this.api.saveLeaveType(t?.id ?? null, t?.version ?? 1, { ...this.typeForm.getRawValue(), archived }))) !== undefined) this.finish(this.typeDialog());
  }
  private finish(dialog: Dialog): void {
    dialog.close();
    this.notices.saved();
    this.data.reload();
  }
}
