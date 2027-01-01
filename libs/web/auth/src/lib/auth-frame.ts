import { ChangeDetectionStrategy, Component, computed, DOCUMENT, effect, inject, input } from '@angular/core';
import { Avatar, type IconName, Welcome } from '@rivecore/ui';
import { AREA_AUTH, HOME_CLINIC, I18n, TranslatePipe } from '@rivecore/web-core';
import { KnownClinic } from './known-clinic';

const POINTS: Record<'staff' | 'platform', { icon: IconName; text: string }[]> = {
  staff: [{ icon: 'calendar', text: 'auth.stage.day' }, { icon: 'file', text: 'auth.stage.records' }, { icon: 'money', text: 'auth.stage.business' }],
  platform: [{ icon: 'building', text: 'auth.stage.clinics' }, { icon: 'layers', text: 'auth.stage.plans' }, { icon: 'chart', text: 'auth.stage.running' }],
};

/** Around the pages with a password: the clinic this device knows on the stage, or RiveCoreHealth. */
@Component({
  selector: 'rc-auth-frame',
  imports: [Avatar, TranslatePipe, Welcome],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main>
      <rc-welcome [heading]="(platform ? 'auth.stage.platform' : clinic() ? 'auth.stage.known' : 'auth.stage.staff') | t" [points]="points()" [drawing]="!clinic()?.teeth">
        <p welcomeBrand class="brand">
          @if (clinic(); as c) {
            @if (c.slug) {<a [href]="'/c/' + c.slug"><rc-avatar [name]="c.name" /><span><strong>{{ c.name }}</strong><small>{{ 'auth.toWebsite' | t }}</small></span></a>}
            @else {<rc-avatar [name]="c.name" /><span><strong>{{ c.name }}</strong><small>{{ 'app.name' | t }}</small></span>}
          }
          @else if (home) {<a [href]="'/c/' + home"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg><span><strong>{{ 'app.name' | t }}</strong><small>{{ 'auth.toWebsite' | t }}</small></span></a>}
          @else {<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg><span><strong>{{ 'app.name' | t }}</strong><small>{{ (platform ? 'auth.area.platform' : 'auth.area.staff') | t }}</small></span>}
        </p>
        @if (clinic()?.teeth) {<img welcomeArt src="/c/site/scan.webp" alt="" width="1100" height="840" />}
        <h1>{{ heading() }}</h1><ng-content />
      </rc-welcome>
    </main>
  `,
  styles: `
    .brand, .brand a { display: flex; align-items: center; gap: var(--rc-space-3); margin: 0; } .brand a { min-block-size: var(--rc-target); color: inherit; text-decoration: none; } .brand a:hover strong { text-decoration: underline; text-underline-offset: 4px; } .brand span { display: grid; min-inline-size: 0; } .brand strong { font-size: var(--rc-text-md); line-height: 1.3; overflow-wrap: anywhere; } small { color: var(--rc-side-text); font-size: var(--rc-text-xs); }
    svg, rc-avatar { flex: none; inline-size: 2.5rem; block-size: 2.5rem; border-radius: 12px; background: var(--rc-side-accent); color: var(--rc-side); } svg { padding: 0.5rem; fill: none; stroke: currentColor; stroke-width: 3.5; stroke-linecap: round; }
    img { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; object-fit: contain; }
    h1 { font-size: var(--rc-text-2xl); letter-spacing: -0.02em; }
    @media (max-width: 900px) { h1 { font-size: var(--rc-text-xl); } }
  `,
})
export class AuthFrame {
  readonly heading = input.required<string>();
  protected readonly platform = inject(AREA_AUTH).realm === 'platform';
  protected readonly home = this.platform ? null : inject(HOME_CLINIC);
  private readonly known = inject(KnownClinic);
  private readonly i18n = inject(I18n);
  protected readonly clinic = computed(() => (this.platform ? null : this.known.clinic()));
  protected readonly points = computed(() => POINTS[this.platform ? 'platform' : 'staff'].map((p) => ({ ...p, text: this.i18n.t(p.text) })));

  constructor() {
    const root = inject(DOCUMENT).documentElement;
    effect(() => {
      const theme = this.clinic()?.theme;
      if (theme) root.dataset['theme'] = theme; else delete root.dataset['theme'];
    });
  }
}
