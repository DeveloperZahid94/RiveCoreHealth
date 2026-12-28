import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Alert } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { CodeForm } from './code-form';
import { PortalStore } from './portal.store';

@Component({
  selector: 'rc-portal-login-page',
  imports: [Alert, CodeForm, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="rc-card rc-stack">
      <h1>{{ 'portal.signIn' | t }}</h1>
      @if (ended()) {<rc-alert kind="info">{{ 'portal.ended' | t }}</rc-alert>}
      <p>{{ 'portal.signInText' | t }}</p>
      <rc-code-form (done)="go()" />
    </section>
  `,
  styles: `h1 { font-size: var(--rc-text-xl); }`,
})
export default class LoginPage {
  readonly returnUrl = input<string>();
  readonly ended = input<string>();
  private readonly router = inject(Router);
  private readonly store = inject(PortalStore);
  protected go(): void {
    const back = this.returnUrl(), base = this.store.base();
    // Only to pages of this clinic: the address comes from the link.
    void this.router.navigateByUrl(back?.startsWith(`${base}/`) ? back : `${base}/overview`);
  }
}
