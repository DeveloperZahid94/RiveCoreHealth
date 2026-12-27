import { ChangeDetectionStrategy, Component, effect, inject, resource } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Alert, Field, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { injectNotices, orNull, refill } from './shared';

/** Rules for visits and prescriptions. */
@Component({
  selector: 'rc-clinical-settings-page',
  imports: [Alert, Field, InputDirective, LoadState, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'staff.rules.title' | t }}</h1>
    <rc-load-state [of]="settings" />
    @if (settings.hasValue()) {
      <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save(settings.value().version)" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'staff.rules.backdate' | t" [hint]="'staff.rules.backdateHint' | t" [error]="state.error('backdateHours')" [required]="true"><input rcInput type="number" min="1" max="720" formControlName="backdateHours" /></rc-field>
        <rc-field [label]="'staff.rules.valid' | t" [error]="state.error('rxValidDays')" [required]="true"><input rcInput type="number" min="1" max="365" formControlName="rxValidDays" /></rc-field>
        <rc-field [label]="'staff.rules.note' | t" [hint]="'staff.rules.noteHint' | t" [error]="state.error('prescriptionNote')"><input rcInput maxlength="300" formControlName="prescriptionNote" autocomplete="off" /></rc-field>
        <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button></div>
      </form>
    }
  `,
  styles: `:host { display: block; max-inline-size: 40rem; }`,
})
export default class ClinicalSettingsPage {
  private readonly api = inject(ClinicApi);
  private readonly notices = injectNotices();
  protected readonly settings = resource({ loader: () => this.api.settings() });
  protected readonly form = inject(NonNullableFormBuilder).group({
    backdateHours: [48, [Validators.required, Validators.min(1), Validators.max(720)]], rxValidDays: [30, [Validators.required, Validators.min(1), Validators.max(365)]], prescriptionNote: [''],
  });
  protected readonly state = new FormState(this.form);

  constructor() {
    protectUnsaved(() => this.form.dirty);
    effect(() => {
      if (!this.settings.hasValue()) return;
      const c = this.settings.value().clinical;
      refill(this.form, { ...c, prescriptionNote: c.prescriptionNote ?? '' });
    });
  }
  protected async save(version: number): Promise<void> {
    const { prescriptionNote, ...v } = this.form.getRawValue();
    if (!(await this.state.submit(() => this.api.saveSettings('clinical', version, { ...v, prescriptionNote: orNull(prescriptionNote) })))) return;
    this.notices.saved();
    this.settings.reload();
  }
}
