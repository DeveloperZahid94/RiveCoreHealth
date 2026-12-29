import { ChangeDetectionStrategy, Component, effect, inject, input, resource, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { type PatientLine, type Sex, SEXES } from '@rivecore/contracts';
import { Alert, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { PatientApi } from '../patient-api';
import { type Birth, BirthField, validBirth } from './birth-field';
import { AgePipe, SEX_LABEL } from './patient-text';

/** Registration in under a minute: only what is needed today. The rest is added on the record. */
@Component({
  selector: 'rc-new-patient-page',
  imports: [AgePipe, Alert, BirthField, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'staff.patients.new' | t }}</h1>
    <rc-load-state [of]="branches" />
    @if (branches.hasValue()) {
      <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'staff.field.fullName' | t" [error]="state.error('fullName')" [required]="true"><input rcInput formControlName="fullName" autocomplete="off" /></rc-field>
        <div class="rc-fields">
          <rc-field [label]="'staff.patient.sex' | t" [error]="state.error('sex')" [required]="true"><select rcInput formControlName="sex"><option value="">{{ 'staff.choose' | t }}</option>@for (s of sexes; track s) {<option [value]="s">{{ sexLabel[s] | t }}</option>}</select></rc-field>
          <rc-birth-field formControlName="birth" [error]="state.error('birth') || state.error('birthDate')" />
        </div>
        <div class="rc-fields">
          <rc-field [label]="'staff.field.phone' | t" [error]="state.error('phone')" [required]="true"><input rcInput type="tel" formControlName="phone" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.field.email' | t" [hint]="'staff.patient.emailHint' | t" [error]="state.error('email')"><input rcInput type="email" formControlName="email" autocomplete="off" /></rc-field>
          @if (branches.value().length > 1) {
            <rc-field [label]="'staff.patient.branch' | t" [error]="state.error('branchId')" [required]="true"><select rcInput formControlName="branchId"><option value="">{{ 'staff.choose' | t }}</option>@for (b of branches.value(); track b.id) {<option [value]="b.id">{{ b.name }}</option>}</select></rc-field>
          }
        </div>
        @if (store.whatsapp()) {<label class="rc-check"><input type="checkbox" formControlName="wantsWhatsapp" />{{ 'staff.patient.whatsapp' | t }}</label>}
        @if (duplicates().length) {
          <section class="rc-stack" role="alert" aria-labelledby="dup">
            <h2 id="dup">{{ 'staff.patient.maybeKnown' | t }}</h2>
            <ul>
              @for (p of duplicates(); track p.id) {
                <li><a [routerLink]="['/patients', p.id]">{{ p.fullName }}</a><span class="rc-muted">, {{ p.mrn }}@if (p.birthDate) {, {{ p.birthDate | age: p.birthEstimated }}, {{ p.phone }}}</span></li>
              }
            </ul>
          </section>
        }
        <div class="rc-row">
          <button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()"><rc-icon name="check" />{{ (duplicates().length ? 'staff.patient.registerAnyway' : 'staff.patient.register') | t }}</button>
          <a class="rc-btn" routerLink="/patients">{{ 'staff.cancel' | t }}</a>
        </div>
        <p class="rc-muted">{{ 'staff.patient.moreLater' | t }}</p>
      </form>
    }
  `,
  styles: `:host { display: block; } section { padding: var(--rc-space-4); border-radius: var(--rc-radius); background: var(--rc-warning-soft); } section h2 { font-size: var(--rc-text-md); } ul { margin: 0; padding-inline-start: var(--rc-space-6); } li a { display: inline-block; padding-block: var(--rc-space-3); } section .rc-muted { color: inherit; }`,
})
export default class NewPatientPage {
  /** Registered while booking: go on there, with the patient. */
  readonly next = input<string>();
  private readonly back = (history.state as { back?: Record<string, string> } | null)?.back;
  private readonly api = inject(PatientApi);
  private readonly clinic = inject(ClinicApi);
  private readonly router = inject(Router);
  private readonly notices = injectSaved();
  protected readonly store = inject(ClinicStore);
  protected readonly sexes = SEXES;
  protected readonly sexLabel = SEX_LABEL;
  protected readonly branches = resource({ loader: () => this.clinic.branches() });
  protected readonly form = inject(NonNullableFormBuilder).group({
    fullName: ['', [Validators.required, Validators.minLength(2)]], sex: ['' as Sex | '', Validators.required], birth: [{ date: '', estimated: false } as Birth, validBirth],
    phone: ['', [Validators.required, Validators.minLength(5)]], email: ['', Validators.email], wantsWhatsapp: [false], branchId: ['', Validators.required],
  });
  protected readonly state = new FormState(this.form);
  /** Patients this may be. Changing the form asks again. */
  protected readonly duplicates = signal<PatientLine[]>([]);

  constructor() {
    protectUnsaved(() => this.form.dirty);
    this.form.valueChanges.subscribe(() => this.duplicates.set([]));
    effect(() => {
      const all = this.branches.hasValue() ? this.branches.value() : [];
      if (all.length === 1) this.form.controls.branchId.setValue(all[0].id);
    });
  }
  protected async save(): Promise<void> {
    const { birth, sex, ...rest } = this.form.getRawValue();
    const data = { ...rest, sex: sex as Sex, birthDate: birth.date, birthEstimated: birth.estimated };
    const duplicateOk = this.duplicates().length > 0;
    const saved = await this.state.submit(async () => {
      if (!duplicateOk) {
        const known = await this.api.duplicates(data);
        if (known.length) return void this.duplicates.set(known);
      }
      return this.api.register({ ...data, duplicateOk });
    });
    if (saved) {
      this.notices.saved();
      if (this.next() === 'book' || this.next() === 'walk-in') await this.goOn(saved.id);
      else void this.router.navigate(['/patients', saved.id]);
    } else this.form.markAsDirty(); // nothing is saved yet
  }
  private async goOn(id: string): Promise<void> {
    const { mrn, fullName } = await this.api.patient(id);
    const queryParams = Object.fromEntries(Object.entries(this.back ?? {}).filter(([, v]) => v));
    void this.router.navigate(['/appointments', this.next() === 'book' ? 'new' : 'walk-in'], { queryParams, state: { patient: { id, mrn, fullName } } });
  }
}
