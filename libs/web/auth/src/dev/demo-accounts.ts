import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { AuthRealm } from '@rivecore/contracts';
import accounts from './demo-accounts.json';

/**
 * Fills in the sign-in form with an account that `npm run demo` made. Development only: the
 * sign-in page leaves it out of production builds, so its text is not in the language files.
 */
@Component({
  selector: 'rc-demo-accounts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack', role: 'group', 'aria-label': 'Demo accounts' },
  template: `
    <p class="rc-muted">Local demo accounts: choose one to fill in the form. If they do not work, run <code>npm run demo</code>.</p>
    <div class="rc-row">
      @for (a of list(); track a.email) {<button type="button" class="rc-btn" (click)="pick()(a.email, password)">{{ a.label }}</button>}
    </div>
  `,
  styles: `:host { padding-block-start: var(--rc-space-4); border-block-start: 1px dashed var(--rc-border-strong); }`,
})
export class DemoAccounts {
  readonly realm = input.required<AuthRealm>();
  readonly pick = input.required<(email: string, password: string) => void>();
  protected readonly password = accounts.password;
  protected readonly list = computed(() => accounts[this.realm()]);
}
