import { ChangeDetectionStrategy, Component, computed, inject, resource, viewChild } from '@angular/core';
import { FormBuilder, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager } from '@rivecore/ui';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { ClinicalApi } from '../clinical-api';
import { DirectionsPipe, RX_STATUS, vitalsRead } from '../clinical/clinical-text';
import { VitalsDialog } from '../clinical/vitals-dialog';
import { VitalsTrend } from '../clinical/vitals-trend';
import { onLiveChange } from '../live';
import { today } from './patient-text';
import { PatientStore } from './patient.store';

/** What was found, measured and prescribed, newest first. */
@Component({
  selector: 'rc-patient-visits',
  imports: [Alert, BranchPicker, DayPipe, Dialog, DirectionsPipe, Field, Icon, InputDirective, LoadState, Pager, ReactiveFormsModule, RouterLink, TranslatePipe, VitalsDialog, VitalsTrend],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (store.patient(); as p) {
      @if (action.summary()) {<rc-alert [requestId]="action.requestId()">{{ action.summary() }}</rc-alert>}
      @if (open() && p.status !== 'deceased') {
        <div class="rc-row">
          @if (clinic.can('emr.write')) {<button type="button" class="rc-btn rc-btn-primary" [disabled]="action.busy() || !branch.id()" (click)="start(p.id)"><rc-icon name="plus" />{{ 'staff.consult.start' | t }}</button>
            <button type="button" class="rc-btn" [disabled]="!branch.id()" (click)="askLater()">{{ 'staff.visits.later' | t }}</button>}
          @if (clinic.can('emr.vitals')) {<button type="button" class="rc-btn" (click)="vitals()?.open(p)">{{ 'staff.vitals.add' | t }}</button>}
          <rc-branch-picker />
        </div>
      }
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @let d = data.value();
        <section class="rc-card rc-stack" aria-labelledby="v-visits"><h2 id="v-visits">{{ 'staff.visits.title' | t }}</h2>
          <ul>@for (v of visits.rows(); track v.id) {
            <li><span><a [routerLink]="['/visits', v.id]">{{ v.visit.day | day }}, {{ v.visit.time }}</a><br />@if (v.diagnoses.length) {<strong>{{ v.diagnoses.join(', ') }}</strong><br />}<span class="rc-muted">{{ v.practitioner }}, {{ v.branch }}@if (v.procedures.length) { · {{ v.procedures.join(', ') }}}</span></span>
              @if (v.status === 'open') {<span class="rc-badge rc-badge-warning">{{ 'staff.visits.unsigned' | t }}</span>}</li>
          } @empty {<li class="rc-muted">{{ 'staff.visits.none' | t }}</li>}</ul><rc-pager [of]="visits" /></section>
        <section class="rc-card rc-stack" aria-labelledby="v-rx"><h2 id="v-rx">{{ 'staff.rx.title' | t }}</h2>
          <ul>@for (r of prescriptions.rows(); track r.id) {
            <li><span><a [routerLink]="['/visits/prescription', r.id]">{{ r.number }}</a>&ngsp;<span class="rc-muted">{{ (r.day ?? '') | day }}, {{ r.practitioner }}</span>@for (l of r.items; track l.id) {<br /><strong>{{ l.name }}</strong>&ngsp;{{ l | directions }}}</span>
              <span class="rc-badge" [class]="status[r.status].badge">{{ status[r.status].label | t }}</span></li>
          } @empty {<li class="rc-muted">{{ 'staff.visits.noRx' | t }}</li>}</ul><rc-pager [of]="prescriptions" /></section>
        <section class="rc-card rc-stack" aria-labelledby="v-vitals"><h2 id="v-vitals">{{ 'staff.vitals.title' | t }}</h2>
          <rc-vitals-trend [vitals]="d.vitals" />
          <ul>@for (v of measured.rows(); track v.id) {<li><span><strong>{{ v.measured.day | day }}, {{ v.measured.time }}</strong>&ngsp;<span class="rc-muted">{{ v.by }}</span><br />@for (x of read(v); track x.label; let last = $last) {{{ x.label | t }} {{ x.value }}{{ last ? '' : ' · ' }}}</span></li>}
          @empty {<li class="rc-muted">{{ 'staff.visits.noVitals' | t }}</li>}</ul><rc-pager [of]="measured" /></section>
      }
      @if (branch.id(); as b) {<rc-vitals-dialog [branchId]="b" (saved)="data.reload()" />}
      <rc-dialog #laterDialog [heading]="'staff.visits.later' | t">
        <form id="later-form" class="rc-stack" [formGroup]="form" (ngSubmit)="enter(p.id)" novalidate>
          <p class="rc-muted">{{ 'staff.visits.laterText' | t }}</p>
          @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
          <div class="rc-fields"><rc-field [label]="'staff.visits.day' | t" [error]="state.error('day')" [required]="true"><input rcInput type="date" formControlName="day" /></rc-field>
            <rc-field [label]="'staff.visits.time' | t" [error]="state.error('time')" [required]="true"><input rcInput type="time" formControlName="time" /></rc-field></div>
        </form>
        <button rcDialogActions type="button" class="rc-btn" (click)="laterDialog.close()">{{ 'staff.cancel' | t }}</button>
        <button rcDialogActions type="submit" form="later-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()">{{ 'staff.consult.start' | t }}</button>
      </rc-dialog>
    }
  `,
  styles: `
    ul { display: grid; margin: 0; padding: 0; list-style: none; }
    li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--rc-space-2); min-block-size: var(--rc-target); padding-block: var(--rc-space-2); }
    li > span:first-child { flex: 1 1 14rem; min-inline-size: 0; overflow-wrap: anywhere; } li + li { border-block-start: 1px solid var(--rc-border); }
    li a { display: inline-block; padding-block: var(--rc-space-2); font-weight: 600; }
  `,
})
export default class PatientVisitsPage {
  protected readonly store = inject(PatientStore);
  protected readonly clinic = inject(ClinicStore);
  protected readonly branch = inject(BranchStore);
  private readonly api = inject(ClinicalApi);
  protected readonly status = RX_STATUS;
  protected readonly read = vitalsRead;
  protected readonly open = computed(() => !this.store.patient()?.mergedInto && this.clinic.clinic()?.status !== 'read_only');
  protected readonly data = resource({ params: () => this.store.patient()?.id, loader: ({ params }) => this.api.ofPatient(params) });
  protected readonly visits = listPages(() => (this.data.hasValue() ? this.data.value().visits : []));
  protected readonly prescriptions = listPages(() => (this.data.hasValue() ? this.data.value().prescriptions : []));
  protected readonly measured = listPages(() => (this.data.hasValue() ? this.data.value().vitals : []));
  protected readonly vitals = viewChild(VitalsDialog);
  private readonly laterDialog = viewChild<Dialog>('laterDialog');
  protected readonly action = new FormState(inject(FormBuilder).group({}));
  protected readonly form = inject(NonNullableFormBuilder).group({ day: ['', Validators.required], time: ['', Validators.required] });
  protected readonly state = new FormState(this.form);

  constructor() {
    onLiveChange(this.branch.id, ['visit.changed', 'prescription.issued', 'prescription.cancelled'], () => this.data.reload());
  }
  protected async start(patientId: string): Promise<void> {
    const branchId = this.branch.id();
    if (branchId) await this.action.submit(() => this.api.open({ patientId, branchId }));
  }
  protected askLater(): void {
    this.form.reset({ day: today(), time: '' });
    this.state.reset();
    this.laterDialog()?.open();
  }
  protected async enter(patientId: string): Promise<void> {
    const branchId = this.branch.id();
    if (branchId) await this.state.submit(() => this.api.open({ patientId, branchId, ...this.form.getRawValue() }));
  }
}
