import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Alert } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';

/** Shown once, right after two-step sign-in is switched on. */
@Component({
  selector: 'rc-recovery-codes',
  imports: [Alert, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <rc-alert kind="warning">{{ 'auth.recovery.text' | t }}</rc-alert>
    <ul [attr.aria-label]="'auth.recovery.title' | t">@for (code of codes(); track code) {<li><code>{{ code }}</code></li>}</ul>
    <button type="button" class="rc-btn rc-btn-primary" (click)="saved.emit()">{{ 'auth.recovery.saved' | t }}</button>
  `,
  styles: `
    ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr)); gap: var(--rc-space-2); margin: 0; padding: var(--rc-space-4); background: var(--rc-surface-sunken); border-radius: var(--rc-radius); list-style: none; }
    code { font-size: var(--rc-text-sm); }
  `,
})
export class RecoveryCodes {
  readonly codes = input.required<readonly string[]>();
  readonly saved = output();
}
