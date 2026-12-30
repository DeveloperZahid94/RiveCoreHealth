import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, type ElementRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Icon, type IconName, ModeButton } from '@rivecore/ui';
import { ColorMode, PatientAuth, TranslatePipe } from '@rivecore/web-core';
import { filter, skip } from 'rxjs';
import { PortalStore } from './portal.store';

const PAGES: { path: string; label: string; icon: IconName }[] = [
  { path: '/overview', label: 'portal.nav.overview', icon: 'layers' }, { path: '/visits', label: 'portal.nav.visits', icon: 'calendar' },
  { path: '/records', label: 'portal.nav.records', icon: 'file' }, { path: '/me', label: 'portal.nav.me', icon: 'user' }, { path: '', label: 'portal.nav.clinic', icon: 'building' },
];

/** Around every page of the portal: the clinic's name on top; for patients who are signed in a bar at the thumb. */
@Component({
  selector: 'rc-portal-frame',
  imports: [Icon, ModeButton, RouterLink, RouterLinkActive, RouterOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.rc-dock]': '!!auth.session()', '[class.site]': 'full()', '[attr.data-dark]': "mode.dark() ? '' : null", '[attr.data-look]': "store.clinic()?.site?.design === 'simple' ? null : store.clinic()?.site?.look" },
  template: `
    <a class="skip" href="#main" (click)="skip($event)">{{ 'app.skip' | t }}</a>
    <div class="bar" [class.in]="auth.session()">
    @if (!full() && store.clinic(); as c) {
      <header>
        <a class="clinic" [routerLink]="store.base()">@if (c.hasLogo) {<img [src]="store.url('/logo')" alt="" />}<strong>{{ c.name }}</strong></a>
        <rc-mode-button class="mode" />
        @if (!auth.session()) {<a class="rc-btn rc-btn-quiet" [routerLink]="store.base() + '/login'"><rc-icon name="user" />{{ 'portal.signIn' | t }}</a>}
      </header>
    }
    @if (auth.session()) {
      <nav [attr.aria-label]="'app.mainNav' | t">
        @for (p of pages; track p.path) {
          <a [routerLink]="store.base() + p.path" routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: !p.path }"><rc-icon [name]="p.icon" />{{ p.label | t }}</a>
        }
      </nav>
    }
    </div>
    <main #main id="main" tabindex="-1" [class.rc-portal]="!full()" [class.wide]="wide()"><router-outlet /></main>
  `,
  styleUrl: './site/looks.scss',
  styles: `
    :host { --wide: 104rem; display: block; min-block-size: 100dvh; } :host(.site) nav { display: none; }
    header { display: flex; align-items: center; justify-content: space-between; gap: var(--rc-space-3); min-block-size: 56px; padding-inline: var(--rc-space-4); border-block-end: 1px solid var(--rc-border); background: var(--rc-surface-raised); }
    .clinic { display: flex; align-items: center; gap: var(--rc-space-3); min-inline-size: 0; min-block-size: var(--rc-target); color: var(--rc-text); font-size: var(--rc-text-md); text-decoration: none; }
    .clinic strong { overflow: hidden; text-overflow: ellipsis; } .clinic img { flex: none; max-inline-size: 5rem; block-size: 36px; object-fit: contain; }
    header .rc-btn { flex: none; } .mode { margin-inline-start: auto; }
    main { outline: none; } main.wide { max-inline-size: var(--wide); }
    nav { display: flex; justify-content: center; background: var(--rc-surface-raised); border-block-end: 1px solid var(--rc-border); }
    nav a { display: flex; align-items: center; justify-content: center; gap: var(--rc-space-2); min-block-size: var(--rc-target); padding: var(--rc-space-1) var(--rc-space-4); border-block-end: 3px solid transparent; color: var(--rc-text-muted); font-weight: 600; text-decoration: none; }
    nav a.active { border-color: var(--rc-brand); color: var(--rc-brand-strong); }
    nav a:focus-visible { outline-offset: -3px; }
    @media (min-width: 861px) {
      .bar.in { position: sticky; z-index: 15; inset-block-start: 0; display: flex; justify-content: space-between; gap: var(--rc-space-6); padding-inline: calc(max(0px, (100vw - var(--wide)) / 2) + var(--rc-space-4)); border-block-end: 1px solid var(--rc-border); background: color-mix(in srgb, var(--rc-surface-raised) 90%, transparent); backdrop-filter: blur(16px); } :host(.site) .bar { display: none; }
      .bar.in :is(header, nav) { min-block-size: 68px; padding: 0; border: 0; background: none; } .bar.in header { min-inline-size: 0; } .bar.in nav { align-items: center; gap: var(--rc-space-1); } .bar.in nav a { border: 0; border-radius: var(--rc-radius-pill); font-size: var(--rc-text-sm); white-space: nowrap; } .bar.in nav a:hover { background: var(--rc-surface-sunken); } .bar.in nav a.active { background: var(--rc-brand); color: var(--rc-text-on-brand); }
    }
    .skip { position: absolute; inset-inline-start: var(--rc-space-4); inset-block-start: -100px; z-index: 50; padding: var(--rc-space-3); background: var(--rc-surface-raised); } .skip:focus { inset-block-start: var(--rc-space-2); }
    @media (max-width: 600px) {
      :host(.site) nav { display: flex; } :host(.site.rc-dock) { --dock: 56px; } :host(.site.rc-dock) main { padding-block-end: calc(56px + env(safe-area-inset-bottom)); }
      nav { position: fixed; z-index: 20; inset-inline: 0; inset-block-end: 0; padding-block-end: env(safe-area-inset-bottom); border-block: 1px solid var(--rc-border) 0; }
      nav a { flex: 1; flex-direction: column; gap: 0; min-block-size: 56px; padding-inline: 0; border-block: 3px solid transparent; border-block-end: 0; font-size: var(--rc-text-xs); }
      :host(.rc-dock:not(.site)) main { padding-block-end: calc(56px + var(--rc-space-8) + env(safe-area-inset-bottom)); }
    }
    @media print { header, nav, .bar, .skip { display: none; } main { max-inline-size: none; padding: 0; } }
  `,
})
export default class PortalFrame {
  protected readonly store = inject(PortalStore);
  protected readonly auth = inject(PatientAuth);
  protected readonly mode = inject(ColorMode);
  protected readonly pages = PAGES;
  private readonly router = inject(Router);
  private readonly path = signal(location.pathname);
  /** The website brings its own bar and the full width; every other page has the portal's. */
  private readonly website = computed(() => this.store.clinic()?.site.design === 'smile' && this.path().replace(/\/$/, '') === this.store.base());
  /** So does signing in, in the look of the website. */
  protected readonly full = computed(() => this.website() || /\/login\/?$/.test(this.path()));
  /** Pages with more to show than a form. */
  protected readonly wide = computed(() => /\/(overview|visits(\/[^/]+)?|records)\/?$/.test(this.path()));
  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');

  constructor() {
    effect(() => { const site = this.store.clinic()?.site; this.mode.designed.set(site?.design !== 'simple' && site?.look === 'midnight'); });
    inject(DestroyRef).onDestroy(() => this.mode.designed.set(false));
    // A new page is announced to people who do not see it. Not the first one: the browser does that.
    const pages = this.router.events.pipe(filter((e) => e instanceof NavigationEnd), takeUntilDestroyed());
    pages.subscribe((e) => this.path.set(e.urlAfterRedirects.split(/[?#]/)[0]));
    pages.pipe(skip(1)).subscribe(() => this.main().nativeElement.focus({ preventScroll: true }));
    void this.auth.ready().catch(() => false); // a patient who comes back sees their own pages at once
  }
  protected skip(event: Event): void {
    event.preventDefault();
    this.main().nativeElement.focus();
  }
}
