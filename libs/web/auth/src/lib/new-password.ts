import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { PASSWORD_MIN, type SignInResult } from '@rivecore/contracts';
import { Alert, Field, InputDirective, Reveal } from '@rivecore/ui';
import { FormState, injectPasswordAuth, TranslatePipe } from '@rivecore/web-core';

/** Chooses the own password, behind a link from an email or a temporary password. Emits what comes after it. */
@Component({
  selector: 'rc-new-password',
  imports: [Alert, Field, InputDirective, ReactiveFormsModule, Reveal, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="rc-stack" [formGroup]="form" (ngSubmit)="send()" novalidate>
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      <!-- Tells password managers whose password this is. -->
      <input type="email" [value]="email()" autocomplete="username" readonly hidden />
      <rc-field [label]="'auth.newPassword' | t" [hint]="'auth.passwordHint' | t: { n: min }" [error]="state.error('password')" [required]="true">
        <rc-reveal [show]="'auth.showPassword' | t" [hide]="'auth.hidePassword' | t"><input rcInput type="password" formControlName="password" autocomplete="new-password" /></rc-reveal>
      </rc-field>
      <button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'auth.set.submit' | t }}</button>
    </form>
  `,
})
export class NewPassword {
  readonly token = input.required<string>();
  readonly email = input.required<string>();
  readonly done = output<SignInResult>();
  protected readonly min = PASSWORD_MIN;
  protected readonly form = inject(NonNullableFormBuilder).group({ password: ['', [Validators.required, Validators.minLength(PASSWORD_MIN)]] });
  protected readonly state = new FormState(this.form);
  private readonly auth = injectPasswordAuth();

  protected async send(): Promise<void> {
    const result = await this.state.submit(() => this.auth.setPassword(this.token(), this.form.getRawValue().password));
    if (result) this.done.emit(result);
  }
}
