import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Alert, Avatar, Icon, type IconName, Welcome } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { CodeForm } from './code-form';
import { PortalStore } from './portal.store';
import { Motion } from './site/motion';
import { SceneView } from './site/scene';

const POINTS: { icon: IconName; text: string }[] = [{ icon: 'calendar', text: 'portal.login.visits' }, { icon: 'download', text: 'portal.login.records' }, { icon: 'money', text: 'portal.login.bills' }];

/** Signing in looks like the clinic's website: its colours and, with the design "Smile", its 3D tooth. */
@Component({
  selector: 'rc-portal-login-page',
  imports: [Alert, Avatar, CodeForm, Icon, RouterLink, SceneView, TranslatePipe, Welcome],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.smile]': 'smile()' },
  template: `
    @if (store.clinic(); as c) {
      <rc-welcome [heading]="(smile() ? 'portal.login.smile' : 'portal.login.care') | t" [points]="points" [drawing]="!smile()">
        <a welcomeBrand class="brand" [routerLink]="store.base()">@if (c.hasLogo) {<img [src]="store.url('/logo')" alt="" />} @else {<rc-avatar [name]="c.name" />}<strong>{{ c.name }}</strong></a>
        @if (smile()) {
          <div welcomeArt class="scene">
            <rc-scene name="hero" [first]="true" [accent]="c.site.look === 'rose' ? '#c08a6a' : '#c29a5f'" />
            <button type="button" (click)="motion.toggle()" [attr.aria-label]="(motion.on() ? 'portal.site.stop' : 'portal.site.play') | t"><svg viewBox="0 0 24 24" aria-hidden="true">@if (motion.on()) {<path d="M8 5v14M16 5v14" />} @else {<path d="M8 5l11 7-11 7Z" />}</svg></button>
          </div>
        }
        <h1>{{ 'portal.signIn' | t }}</h1>
        @if (ended()) {<rc-alert kind="info">{{ 'portal.ended' | t }}</rc-alert>}
        <p class="rc-muted">{{ 'portal.signInText' | t }}</p>
        <rc-code-form (done)="go()" />
        <div class="more">
          @if (c.booking) {<p>{{ 'portal.login.new' | t }}</p><a class="rc-btn" [routerLink]="store.base() + '/book'"><rc-icon name="calendar" />{{ 'portal.book' | t }}</a>}
          @if (c.phone) {<a class="rc-btn rc-btn-quiet" [href]="'tel:' + c.phone"><rc-icon name="phone" />{{ 'portal.call' | t: { phone: c.phone } }}</a>}
        </div>
      </rc-welcome>
    }
  `,
  styles: `
    :host { display: block; --code-width: 100%; }
    :host(.smile) {
      --welcome-ink: var(--rc-text); --welcome-accent: var(--rc-brand); --welcome-on-accent: var(--rc-text-on-brand); --welcome-glass: var(--rc-surface-raised); --welcome-glass-part: 72%;
      --welcome-ground: radial-gradient(52% 46% at 52% 44%, var(--site-near), transparent 72%), radial-gradient(60% 50% at 100% 0, var(--site-tint), transparent), radial-gradient(60% 45% at 0 100%, var(--site-warm), transparent), linear-gradient(140deg, var(--site-top) 20%, var(--site-far));
    }
    .brand { display: inline-flex; align-items: center; gap: var(--rc-space-3); max-inline-size: 100%; min-block-size: var(--rc-target); color: inherit; text-decoration: none; } .brand:hover strong { text-decoration: underline; text-underline-offset: 4px; }
    .brand img { flex: none; max-inline-size: 6rem; block-size: 40px; object-fit: contain; } .brand rc-avatar { inline-size: 2.5rem; block-size: 2.5rem; background: var(--welcome-accent, var(--rc-side-accent)); color: var(--welcome-on-accent, var(--rc-side)); } .brand strong { overflow-wrap: anywhere; line-height: 1.3; }
    .scene { position: absolute; inset: 0; } .scene button { position: absolute; inset: auto 0 0 auto; display: grid; place-items: center; inline-size: var(--rc-target); block-size: var(--rc-target); padding: 0; border: 0; border-radius: 50%; background: none; color: var(--rc-text-muted); cursor: pointer; } .scene button:hover { background: var(--rc-surface-raised); }
    svg { inline-size: 22px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
    h1 { font-size: var(--rc-text-2xl); letter-spacing: -0.02em; }
    .more { display: grid; gap: var(--rc-space-3); margin-block-start: var(--rc-space-2); padding-block-start: var(--rc-space-6); border-block-start: 1px solid var(--rc-border); } .more p { font-weight: 600; } .more:empty { display: none; }
    @media (max-width: 900px) { h1 { font-size: var(--rc-text-xl); } .scene button { inset: -0.25rem 2.5rem auto auto; } }
  `,
})
export default class LoginPage {
  readonly returnUrl = input<string>();
  readonly ended = input<string>();
  private readonly router = inject(Router);
  protected readonly store = inject(PortalStore);
  protected readonly motion = inject(Motion);
  protected readonly smile = computed(() => this.store.clinic()?.site.design === 'smile');
  private readonly i18n = inject(I18n);
  protected readonly points = POINTS.map((p) => ({ ...p, text: this.i18n.t(p.text) }));
  protected go(): void {
    const back = this.returnUrl(), base = this.store.base();
    // Only to pages of this clinic: the address comes from the link.
    void this.router.navigateByUrl(back?.startsWith(`${base}/`) ? back : `${base}/overview`);
  }
}
