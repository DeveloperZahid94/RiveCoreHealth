import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { type FormControl, type FormGroup, type NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Proof } from '@rivecore/contracts';
import { Alert, Field, InputDirective } from '@rivecore/ui';
import { type FormState, TranslatePipe } from '@rivecore/web-core';

export interface ProofForm { password: FormControl<string>; code: FormControl<string> }
export const proofControls = (fb: NonNullableFormBuilder): ProofForm => ({ password: fb.control('', Validators.required), code: fb.control('') });
export const proofOf = ({ password, code }: { password: string; code: string }): Proof => ({ password, ...(code ? { code } : {}) });

/** The admin's own password again, before something that shows a clinic or cannot be undone. */
@Component({
  selector: 'rc-proof-fields',
  imports: [Alert, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (state().summary()) {<rc-alert [requestId]="state().requestId()">{{ state().summary() }}</rc-alert>}
    <div class="rc-fields" [formGroup]="form()">
      <rc-field [label]="'platform.end.password' | t" [error]="state().error('password')" [required]="true"><input rcInput type="password" formControlName="password" autocomplete="current-password" /></rc-field>
      <rc-field [label]="'platform.end.code' | t" [hint]="'platform.end.codeHint' | t" [error]="state().error('code')"><input rcInput formControlName="code" autocomplete="one-time-code" /></rc-field>
    </div>
  `,
  styles: `:host { display: grid; gap: var(--rc-space-4); }`,
})
export class ProofFields {
  // Any form that has the two fields, with others beside them.
  readonly form = input.required<FormGroup<ProofForm>>();
  readonly state = input.required<FormState>();
}
