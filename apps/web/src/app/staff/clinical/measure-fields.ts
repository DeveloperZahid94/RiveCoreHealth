import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { type FormControl, type FormGroup, type NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { VitalsInput } from '@rivecore/contracts';
import { bmi } from '@rivecore/domain';
import { Field, InputDirective } from '@rivecore/ui';
import { type FormState, TranslatePipe } from '@rivecore/web-core';
import { startWith, switchMap } from 'rxjs';
import { MEASURES } from './clinical-text';

export type MeasureForm = FormGroup<Record<string, FormControl<number | null>>>;
export const measureForm = (fb: NonNullableFormBuilder): MeasureForm => fb.group(Object.fromEntries(MEASURES.map((m) => [m.key, fb.control<number | null>(null, [Validators.min(m.min), Validators.max(m.max)])])));
/** Null when nothing was measured. */
export const measured = (form: MeasureForm): VitalsInput | null => (Object.values(form.getRawValue()).some((v) => v !== null) ? (form.getRawValue() as VitalsInput) : null);

/** The fields for what is measured. `path`: where they are in the request, for the server's own messages. */
@Component({
  selector: 'rc-measure-fields',
  imports: [Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fields" [formGroup]="form()">
      @for (m of measures; track m.key) {
        <rc-field [label]="(m.label | t) + ' (' + m.unit + ')'" [error]="state().error(path() + '.' + m.key) || state().error(m.key)"><input rcInput type="number" inputmode="decimal" [min]="m.min" [max]="m.max" [step]="m.step" [formControlName]="m.key" autocomplete="off" /></rc-field>
      }
    </div>
    <p class="rc-muted">{{ 'staff.vitals.bmi' | t }}: {{ index() ?? '–' }}</p>
  `,
  styles: `:host { display: grid; gap: var(--rc-space-3); } p { margin: 0; } .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); gap: var(--rc-space-3); }`,
})
export class MeasureFields {
  readonly form = input.required<MeasureForm>();
  readonly state = input.required<FormState>();
  readonly path = input.required<string>();
  protected readonly measures = MEASURES;
  private readonly values = toSignal(toObservable(this.form).pipe(switchMap((f) => f.valueChanges.pipe(startWith(f.value)))));
  protected readonly index = computed(() => bmi(this.values()?.['weightKg'] ?? null, this.values()?.['heightCm'] ?? null));
}
