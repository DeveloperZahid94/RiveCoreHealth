import { ChangeDetectionStrategy, Component, inject, input, output, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Alert, Dialog } from '@rivecore/ui';
import { FormState, I18n, TranslatePipe } from '@rivecore/web-core';
import { ClinicalApi } from '../clinical-api';
import { injectSaved } from '../forms';
import { measured, measureForm, MeasureFields } from './measure-fields';

/** What was measured, for one patient. Opened from the visit and the record. */
@Component({
  selector: 'rc-vitals-dialog',
  imports: [Alert, Dialog, MeasureFields, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="'staff.vitals.of' | t: { name: name() }">
      <form [id]="id" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-measure-fields [form]="form" [state]="state" path="values" />
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" [attr.form]="id" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
})
export class VitalsDialog {
  readonly branchId = input.required<string>();
  readonly saved = output();
  private readonly api = inject(ClinicalApi);
  private readonly i18n = inject(I18n);
  private readonly notices = injectSaved();
  protected readonly id = 'vitals-form';
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly form = measureForm(inject(NonNullableFormBuilder));
  protected readonly state = new FormState(this.form);
  private patient = '';
  protected readonly name = signal('');

  open(patient: { id: string; fullName: string }): void {
    this.patient = patient.id;
    this.name.set(patient.fullName);
    this.form.reset();
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const values = measured(this.form);
    if (!values) return this.state.summary.set(this.i18n.t('staff.vitals.none'));
    if (!(await this.state.submit(() => this.api.addVitals(this.patient, this.branchId(), values)))) return;
    this.dialog().close();
    this.notices.saved();
    this.saved.emit();
  }
}
