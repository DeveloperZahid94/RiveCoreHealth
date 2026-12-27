import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { SignInResult } from '@rivecore/contracts';
import { Alert, Field, InputDirective } from '@rivecore/ui';
import { FormState, injectPasswordAuth, TranslatePipe } from '@rivecore/web-core';
import { RecoveryCodes } from './recovery-codes';
import { TotpSetup } from './totp-setup';

/** After the password: the code, or setting up two-step sign-in first. Emits when the person is in. */
@Component({
  selector: 'rc-second-step',
  imports: [Alert, Field, InputDirective, ReactiveFormsModule, RecoveryCodes, TotpSetup, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (codes(); as list) {
      <rc-recovery-codes [codes]="list" (saved)="done.emit()" />
    } @else {
      <form class="rc-stack" [formGroup]="form" (ngSubmit)="send()" novalidate>
        @if (state.summary() && !state.error('code')) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        @if (setup(); as s) {<rc-totp-setup [setup]="s" />}
        <rc-field [label]="'auth.code.label' | t" [hint]="(setup() ? 'auth.code.hintSetup' : 'auth.code.hint') | t" [error]="state.error('code')" [required]="true">
          <input rcInput formControlName="code" autocomplete="one-time-code" autocapitalize="none" spellcheck="false" />
        </rc-field>
        <button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'auth.code.submit' | t }}</button>
      </form>
    }
  `,
})
export class SecondStep {
  readonly step = input.required<Exclude<SignInResult, { step: 'signed_in' }>>();
  readonly done = output();
  protected readonly setup = computed(() => {
    const s = this.step();
    return s.step === 'setup' ? s.setup : undefined;
  });
  protected readonly codes = signal<string[] | undefined>(undefined);
  protected readonly form = inject(NonNullableFormBuilder).group({ code: ['', Validators.required] });
  protected readonly state = new FormState(this.form);
  private readonly auth = injectPasswordAuth();

  protected async send(): Promise<void> {
    const result = await this.state.submit(() => this.auth.confirmCode(this.step().challenge, this.form.getRawValue().code));
    if (result?.step !== 'signed_in') return;
    if (result.recoveryCodes) this.codes.set(result.recoveryCodes);
    else this.done.emit();
  }
}
