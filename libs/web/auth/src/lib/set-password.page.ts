import { ChangeDetectionStrategy, Component, inject, resource, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { PASSWORD_MIN, type SignInResult } from '@rivecore/contracts';
import { Alert, Field, InputDirective, LoadState, Reveal } from '@rivecore/ui';
import { ApiError, FormState, I18n, injectPasswordAuth, TranslatePipe } from '@rivecore/web-core';
import { AuthFrame } from './auth-frame';
import { SecondStep } from './second-step';

/** Behind the link in an invitation or reset email. The token is after the #. */
@Component({
  selector: 'rc-set-password-page',
  imports: [Alert, AuthFrame, Field, InputDirective, LoadState, ReactiveFormsModule, Reveal, RouterLink, SecondStep, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (next(); as step) {
      <rc-auth-frame [heading]="(step.step === 'setup' ? 'auth.setup.title' : 'auth.code.title') | t">
        <rc-second-step [step]="step" (done)="enter()" />
      </rc-auth-frame>
    } @else {
      <rc-auth-frame [heading]="heading()">
        <rc-load-state [of]="link" />
        @if (link.hasValue()) {
          @let info = link.value();
          @if (info) {
            <p>{{ (info.kind === 'invitation' ? 'auth.set.welcome' : 'auth.set.reset') | t: { name: info.fullName, email: info.email } }}</p>
            @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
            <form class="rc-stack" [formGroup]="form" (ngSubmit)="send()" novalidate>
              <!-- Tells password managers whose password this is. -->
              <input type="email" [value]="info.email" autocomplete="username" readonly hidden />
              <rc-field [label]="'auth.newPassword' | t" [hint]="'auth.passwordHint' | t: { n: min }" [error]="state.error('password')" [required]="true">
                <rc-reveal [show]="'auth.showPassword' | t" [hide]="'auth.hidePassword' | t"><input rcInput type="password" formControlName="password" autocomplete="new-password" /></rc-reveal>
              </rc-field>
              <button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'auth.set.submit' | t }}</button>
            </form>
          } @else {
            <rc-alert>{{ 'auth.set.expired' | t }}</rc-alert>
            <a class="rc-btn" [routerLink]="auth.base + '/forgot-password'">{{ 'auth.set.newLink' | t }}</a>
            <a class="rc-btn rc-btn-quiet" [routerLink]="auth.base + '/login'">{{ 'auth.backToSignIn' | t }}</a>
          }
        }
      </rc-auth-frame>
    }
  `,
})
export default class SetPasswordPage {
  protected readonly auth = injectPasswordAuth();
  protected readonly min = PASSWORD_MIN;
  private readonly token = inject(ActivatedRoute).snapshot.fragment ?? '';
  /** null: the link no longer works. */
  protected readonly link = resource({
    loader: () => this.auth.linkInfo(this.token).catch((e) => {
      if (e instanceof ApiError && (e.status === 404 || e.status === 400)) return null;
      throw e;
    }),
  });
  protected readonly next = signal<Exclude<SignInResult, { step: 'signed_in' }> | undefined>(undefined);
  protected readonly form = inject(NonNullableFormBuilder).group({ password: ['', [Validators.required, Validators.minLength(PASSWORD_MIN)]] });
  protected readonly state = new FormState(this.form);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);

  protected heading(): string {
    const info = this.link.hasValue() ? this.link.value() : undefined;
    return info?.kind === 'invitation' ? this.i18n.t('auth.set.titleInvitation', { organisation: info.organisation }) : this.i18n.t('auth.set.title');
  }
  protected async send(): Promise<void> {
    const result = await this.state.submit(() => this.auth.setPassword(this.token, this.form.getRawValue().password));
    if (!result) return;
    if (result.step === 'signed_in') this.enter();
    else this.next.set(result);
  }
  protected enter(): void {
    void this.router.navigateByUrl(this.auth.base || '/', { replaceUrl: true });
  }
}
