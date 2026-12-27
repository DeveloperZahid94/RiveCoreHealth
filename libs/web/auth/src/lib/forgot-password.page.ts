import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Alert, Field, InputDirective } from '@rivecore/ui';
import { FormState, injectPasswordAuth, TranslatePipe } from '@rivecore/web-core';
import { AuthFrame } from './auth-frame';

@Component({
  selector: 'rc-forgot-password-page',
  imports: [Alert, AuthFrame, Field, InputDirective, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-auth-frame [heading]="'auth.forgot.title' | t">
      @if (sent()) {
        <rc-alert kind="success">{{ 'auth.forgot.sent' | t }}</rc-alert>
      } @else {
        <p>{{ 'auth.forgot.text' | t }}</p>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <form class="rc-stack" [formGroup]="form" (ngSubmit)="send()" novalidate>
          <rc-field [label]="'auth.email' | t" [error]="state.error('email')" [required]="true">
            <input rcInput type="email" formControlName="email" autocomplete="username" />
          </rc-field>
          <button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'auth.forgot.submit' | t }}</button>
        </form>
      }
      <a class="rc-btn rc-btn-quiet" [routerLink]="auth.base + '/login'">{{ 'auth.backToSignIn' | t }}</a>
    </rc-auth-frame>
  `,
})
export default class ForgotPasswordPage {
  protected readonly auth = injectPasswordAuth();
  protected readonly sent = signal(false);
  protected readonly form = inject(NonNullableFormBuilder).group({ email: ['', [Validators.required, Validators.email]] });
  protected readonly state = new FormState(this.form);

  protected async send(): Promise<void> {
    if ((await this.state.submit(() => this.auth.forgotPassword(this.form.getRawValue().email))) !== undefined) this.sent.set(true);
  }
}
