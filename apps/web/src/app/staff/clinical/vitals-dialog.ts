import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { bmi } from '@rivecore/domain';
import type { VitalsInput } from '@rivecore/contracts';
import { Alert, Dialog, Field, InputDirective } from '@rivecore/ui';
import { FormState, I18n, TranslatePipe } from '@rivecore/web-core';
import { ClinicalApi } from '../clinical-api';
import { injectSaved } from '../forms';
import { MEASURES } from './clinical-text';

/** What was measured, for one patient. Opened from the queue, the visit and the record. */
@Component({
  selector: 'rc-vitals-dialog',
  imports: [Alert, Dialog, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="'staff.vitals.of' | t: { name: name() }">
      <form [id]="id" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="fields">
          @for (m of measures; track m.key) {
            <rc-field [label]="(m.label | t) + ' (' + m.unit + ')'" [error]="state.error('values.' + m.key) || state.error(m.key)"><input rcInput type="number" inputmode="decimal" [min]="m.min" [max]="m.max" [step]="m.step" [formControlName]="m.key" autocomplete="off" /></rc-field>
          }
        </div>
        <p class="rc-muted">{{ 'staff.vitals.bmi' | t }}: {{ index() ?? '–' }}</p>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" [attr.form]="id" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `.fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); gap: var(--rc-space-3); }`,
})
export class VitalsDialog {
  readonly branchId = input.required<string>();
  readonly saved = output();
  private readonly api = inject(ClinicalApi);
  private readonly i18n = inject(I18n);
  private readonly notices = injectSaved();
  protected readonly id = 'vitals-form';
  protected readonly measures = MEASURES;
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly form = inject(NonNullableFormBuilder).group(Object.fromEntries(MEASURES.map((m) => [m.key, [null as number | null, [Validators.min(m.min), Validators.max(m.max)]]])));
  protected readonly state = new FormState(this.form);
  private readonly values = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  protected readonly index = computed(() => bmi((this.values()['weightKg'] as number | null) ?? null, (this.values()['heightCm'] as number | null) ?? null));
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
    if (Object.values(this.form.getRawValue()).every((v) => v === null)) return this.state.summary.set(this.i18n.t('staff.vitals.none'));
    if (!(await this.state.submit(() => this.api.addVitals(this.patient, this.branchId(), this.form.getRawValue() as VitalsInput)))) return;
    this.dialog().close();
    this.notices.saved();
    this.saved.emit();
  }
}
