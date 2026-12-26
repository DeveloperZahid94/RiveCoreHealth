import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { TwoStepSetup } from '@rivecore/contracts';
import { TranslatePipe } from '@rivecore/web-core';

@Component({
  selector: 'rc-totp-setup',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <p>{{ 'auth.setup.text' | t }}</p>
    <img [src]="setup().qr" [alt]="'auth.setup.qr' | t" width="200" height="200" />
    <details><summary>{{ 'auth.setup.manual' | t }}</summary><code>{{ setup().secret }}</code></details>
  `,
  styles: `
    img { justify-self: center; border-radius: var(--rc-radius); }
    summary { display: flex; align-items: center; min-block-size: var(--rc-target); color: var(--rc-brand); cursor: pointer; }
    code { overflow-wrap: anywhere; }
  `,
})
export class TotpSetup {
  readonly setup = input.required<TwoStepSetup>();
}
