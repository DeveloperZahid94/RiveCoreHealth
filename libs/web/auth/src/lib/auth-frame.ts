import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { AREA_AUTH, TranslatePipe } from '@rivecore/web-core';

/** One card in the middle of the page. */
@Component({
  selector: 'rc-auth-frame',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main>
      <p class="brand"><strong>{{ 'app.name' | t }}</strong>&ngsp;<span class="rc-muted">{{ (auth.realm === 'platform' ? 'auth.area.platform' : 'auth.area.staff') | t }}</span></p>
      <section class="rc-card rc-stack"><h1>{{ heading() }}</h1><ng-content /></section>
    </main>
  `,
  styles: `
    :host { display: grid; min-block-size: 100dvh; padding: var(--rc-space-6) var(--rc-space-4); place-items: center; }
    main { display: grid; gap: var(--rc-space-4); inline-size: min(26rem, 100%); }
    .brand { display: flex; flex-wrap: wrap; justify-content: center; column-gap: var(--rc-space-2); font-size: var(--rc-text-md); }
    h1 { font-size: var(--rc-text-xl); }
  `,
})
export class AuthFrame {
  readonly heading = input.required<string>();
  protected readonly auth = inject(AREA_AUTH);
}
