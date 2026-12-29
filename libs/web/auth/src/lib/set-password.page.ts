import { ChangeDetectionStrategy, Component, inject, resource, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { CodeStep, SignInResult } from '@rivecore/contracts';
import { Alert, LoadState } from '@rivecore/ui';
import { ApiError, I18n, injectPasswordAuth, TranslatePipe } from '@rivecore/web-core';
import { AuthFrame } from './auth-frame';
import { NewPassword } from './new-password';
import { SecondStep } from './second-step';

/** Behind the link in an invitation or reset email. The token is after the #. */
@Component({
  selector: 'rc-set-password-page',
  imports: [Alert, AuthFrame, LoadState, NewPassword, RouterLink, SecondStep, TranslatePipe],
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
            <rc-new-password [token]="token" [email]="info.email" (done)="after($event)" />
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
  protected readonly token = inject(ActivatedRoute).snapshot.fragment ?? '';
  /** null: the link no longer works. */
  protected readonly link = resource({
    loader: () => this.auth.linkInfo(this.token).catch((e) => {
      if (e instanceof ApiError && (e.status === 404 || e.status === 400)) return null;
      throw e;
    }),
  });
  protected readonly next = signal<CodeStep | undefined>(undefined);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);

  protected heading(): string {
    const info = this.link.hasValue() ? this.link.value() : undefined;
    return info?.kind === 'invitation' ? this.i18n.t('auth.set.titleInvitation', { organisation: info.organisation }) : this.i18n.t('auth.set.title');
  }
  protected after(result: SignInResult): void {
    if (result.step === 'signed_in') this.enter();
    else if (result.step !== 'new_password') this.next.set(result);
  }
  protected enter(): void {
    void this.router.navigateByUrl(this.auth.base || '/', { replaceUrl: true });
  }
}
