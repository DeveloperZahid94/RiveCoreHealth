import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, type ElementRef, inject, input, type Signal, signal, type Type, viewChild } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AREA_AUTH, TranslatePipe } from '@rivecore/web-core';
import { Avatar } from './avatar';
import { Icon, type IconName } from './icon';
import { IdleDialog } from './idle-dialog';
import { ModeButton } from './mode-button';

export interface NavItem {
  /** Language-file key. */
  label: string;
  link: string;
  icon: IconName;
  /** Heading above the first item of a group. */
  group?: string;
  /** Also in the bar under the thumb on a phone, where up to five fit. */
  thumb?: boolean;
  /** Highlight only on this very address (the area's home page). */
  exact?: boolean;
}

/** A value, or a signal that follows changes, such as a new clinic name. */
type Live<T> = T | (() => T);
const now = <T>(v: Live<T>): T => (typeof v === 'function' ? (v as () => T)() : v);

const KEY = 'rc-menu-closed';
/** Whether a media query matches, also after the window changes. */
function media(query: string): Signal<boolean> {
  const list = matchMedia(query), on = signal(list.matches), change = () => on.set(list.matches);
  list.addEventListener('change', change);
  inject(DestroyRef).onDestroy(() => list.removeEventListener('change', change));
  return on.asReadonly();
}

/** Frame of the staff and platform areas: side navigation; on a tablet a narrow one, on a phone a drawer and a bar under the thumb. Inputs come from route data. */
@Component({
  selector: 'rc-shell',
  imports: [Avatar, Icon, IdleDialog, ModeButton, NgComponentOutlet, RouterLink, RouterLinkActive, RouterOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'closeMenu()', '[class.rail]': 'rail()' },
  template: `
    <a class="skip" href="#main" (click)="skip($event)">{{ 'app.skip' | t }}</a>
    <header>
      <a class="brand" [href]="siteNow() || auth?.base || '/'" [target]="siteNow() ? '_blank' : '_self'" (click)="home($event)"><svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" /><path d="M6 17h5l3-8 5 14 3-6h4" /></svg><strong>{{ 'app.name' | t }}</strong><span class="rc-spoken">{{ (siteNow() ? 'app.toWebsite' : 'app.toHome') | t }}</span></a>
      <button #menu type="button" class="rc-btn rc-btn-quiet rc-btn-icon menu" aria-controls="rc-nav" [attr.aria-expanded]="shown()" [title]="label() | t"
              [attr.aria-label]="label() | t" (click)="toggle()">
        <rc-icon [name]="open() ? 'close' : 'menu'" />
      </button>
      <span class="area">{{ areaNow() | t }}</span>
      @if (tools(); as t) {<div class="tools"><ng-container *ngComponentOutlet="t" /></div>}
      <rc-mode-button class="mode" />
      @if (auth && auth.session(); as s) {
        <a class="rc-btn rc-btn-quiet person" [routerLink]="auth.base + '/account'" [attr.aria-label]="'app.account' | t: { name: s.user.fullName }">
          <rc-avatar [name]="s.user.fullName" /><span>{{ s.user.fullName }}</span></a>
        <button type="button" class="rc-btn rc-btn-quiet rc-btn-icon out" [title]="'app.signOut' | t" (click)="auth.signOut()"><rc-icon name="signOut" /><span class="rc-spoken">{{ 'app.signOut' | t }}</span></button>
      }
    </header>
    <!-- A tap beside the menu closes it; so do Escape and the button. -->
    <!-- eslint-disable-next-line @angular-eslint/template/click-events-have-key-events, @angular-eslint/template/interactive-supports-focus -->
    @if (open()) {<div class="scrim" (click)="open.set(false)"></div>}
    <nav id="rc-nav" [class.open]="open()" [attr.aria-label]="'app.mainNav' | t">
      @for (item of navNow(); track item.link) {
        @if (item.group && item.group !== navNow()[$index - 1]?.group) {<p>{{ item.group | t }}</p>}
        <a [routerLink]="item.link" routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: !!item.exact }">
          <rc-icon [name]="item.icon" /><span>{{ item.label | t }}</span>
        </a>
      }
      <rc-mode-button class="in" [named]="true" />
    </nav>
    <main #main id="main" tabindex="-1">@if (notices(); as n) {<ng-container *ngComponentOutlet="n" />}<router-outlet /></main>
    @if (!open() && thumb().length > 1) {
      <nav class="rc-thumb-bar" [attr.aria-label]="'app.quickNav' | t">
        @for (item of thumb(); track item.link) {
          <a [routerLink]="item.link" routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: !!item.exact }"><rc-icon [name]="item.icon" /><span>{{ item.label | t }}</span></a>
        }
      </nav>
    }
    <rc-idle-dialog />
  `,
  styles: `
    :host { --rc-top: var(--rc-head); display: grid; grid-template: 'head head' var(--rc-head) 'nav main' 1fr / var(--rc-nav-width) minmax(0, 1fr); min-block-size: 100dvh; }
    header { grid-area: head; position: sticky; z-index: 20; inset-block-start: 0; display: flex; align-items: center; gap: var(--rc-space-3); padding-inline-end: var(--rc-space-4); background: var(--rc-surface-raised); border-block-end: 1px solid var(--rc-border); }
    .brand { display: flex; flex: none; align-items: center; align-self: stretch; gap: var(--rc-space-3); box-sizing: border-box; inline-size: var(--rc-nav-width); margin-block-end: -1px; padding-inline: var(--rc-space-6) var(--rc-space-2); background: var(--rc-side); color: var(--rc-side-strong); font-size: var(--rc-text-md); letter-spacing: -0.01em; text-decoration: none; } .brand:hover strong { text-decoration: underline; text-underline-offset: 4px; } .brand:focus-visible { outline-color: var(--rc-side-accent); outline-offset: -4px; }
    .brand svg { flex: none; inline-size: 2rem; block-size: 2rem; } rect { fill: var(--rc-side-raised); } path { fill: none; stroke: var(--rc-side-accent); stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
    .area { overflow: hidden; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
    .tools { flex: none; margin-inline-start: auto; }
    .person { gap: var(--rc-space-2); min-inline-size: 0; margin-inline-start: auto; padding-inline: var(--rc-space-2); }
    .mode { margin-inline-start: auto; color: var(--rc-text-muted); } .tools + .mode, .mode + .person { margin-inline-start: 0; } .in { display: none; }
    .person span { overflow: hidden; max-inline-size: 16ch; text-overflow: ellipsis; white-space: nowrap; }
    .out { flex: none; color: var(--rc-text-muted); }
    /* In the toolbar, its lines above the left edge of the page. */
    .menu { flex: none; margin-inline-start: var(--rc-space-2); }
    .scrim, .rc-thumb-bar { display: none; }
    #rc-nav { grid-area: nav; position: sticky; inset-block-start: var(--rc-head); display: flex; flex-direction: column; gap: 2px; box-sizing: border-box; block-size: calc(100dvh - var(--rc-head)); overflow-y: auto; padding: var(--rc-space-3); background: var(--rc-side); }
    p { margin: var(--rc-space-4) 0 var(--rc-space-1); padding-inline: var(--rc-space-3); color: var(--rc-side-text); font-size: var(--rc-text-xs); font-weight: 600; }
    #rc-nav a { display: flex; flex: none; align-items: center; gap: var(--rc-space-3); min-block-size: var(--rc-target); padding-inline: var(--rc-space-3); border-radius: var(--rc-radius); color: var(--rc-side-text); font-weight: 550; text-decoration: none; }
    #rc-nav a:hover { background: color-mix(in srgb, var(--rc-side-raised) 55%, var(--rc-side)); color: var(--rc-side-strong); }
    #rc-nav a.active { background: var(--rc-side-raised); color: var(--rc-side-strong); box-shadow: inset 3px 0 0 var(--rc-side-accent); }
    #rc-nav a.active rc-icon { color: var(--rc-side-accent); }
    #rc-nav a:focus-visible { outline-color: var(--rc-side-accent); outline-offset: -3px; }
    main { grid-area: main; box-sizing: border-box; inline-size: 100%; padding: var(--rc-space-6) var(--rc-space-8) var(--rc-space-12); outline: none; }
    .skip { position: absolute; inset-inline-start: var(--rc-space-4); inset-block-start: -100px; z-index: 50; padding: var(--rc-space-3); background: var(--rc-surface-raised); }
    .skip:focus { inset-block-start: var(--rc-space-2); }
    /* Closed: an icon above its name. */
    :host(.rail) { grid-template-columns: var(--rc-rail-width) minmax(0, 1fr); }
    :host(.rail) .brand { justify-content: center; inline-size: var(--rc-rail-width); padding: 0; }
    :host(.rail) .brand strong { position: absolute; overflow: hidden; inline-size: 1px; block-size: 1px; clip-path: inset(50%); }
    :host(.rail) #rc-nav:not(.open) { padding-inline: 6px; }
    :host(.rail) #rc-nav:not(.open) a { flex-direction: column; justify-content: center; gap: 2px; min-block-size: 56px; padding: 6px 0; font-size: var(--rc-text-xs); letter-spacing: -0.02em; line-height: 1.2; text-align: center; }
    :host(.rail) #rc-nav:not(.open) p { overflow: hidden; block-size: 1px; margin: var(--rc-space-2) var(--rc-space-3); padding: 0; background: var(--rc-side-raised); color: transparent; }
    @media (max-width: 1024px) {
      main { padding: var(--rc-space-6) var(--rc-space-4); }
      .menu { margin-inline-start: calc(-1 * var(--rc-space-2)); }
      .scrim { display: block; position: fixed; z-index: 18; inset: 0; background: var(--rc-scrim); }
      #rc-nav.open { position: fixed; z-index: 19; inset-block: var(--rc-head) 0; inset-inline-start: 0; inline-size: min(19rem, 84vw); block-size: auto; box-shadow: var(--rc-shadow-3); }
    }
    @media (max-width: 600px) {
      :host { --rc-head: 56px; display: block; }
      header { block-size: var(--rc-head); gap: var(--rc-space-1); padding-inline: var(--rc-space-1); }
      .menu { margin: 0; }
      .brand { inline-size: auto; margin: 0; padding-inline: var(--rc-space-2); background: none; } .brand:focus-visible { outline-color: var(--rc-brand); } .brand strong { position: absolute; overflow: hidden; inline-size: 1px; block-size: 1px; clip-path: inset(50%); } .brand svg { inline-size: 1.875rem; block-size: 1.875rem; } rect { fill: var(--rc-side); }
      .area { flex: 1; margin-inline-start: var(--rc-space-1); }
      .person { flex: none; inline-size: var(--rc-target); padding: 0; } .person rc-avatar { inline-size: 2rem; block-size: 2rem; } .person span { position: absolute; inline-size: 1px; block-size: 1px; clip-path: inset(50%); }
      .mode { display: none; } .in { display: flex; margin-block-start: var(--rc-space-3); padding-block-start: var(--rc-space-3); border-block-start: 1px solid var(--rc-side-raised); color: var(--rc-side-text); } .tools + .mode + .person { margin-inline-start: 0; }
      #rc-nav { display: none; } #rc-nav.open { display: flex; padding-block: var(--rc-space-4); }
      main { padding: var(--rc-space-4) var(--rc-space-3) calc(var(--rc-space-6) + var(--rc-thumb, 0px) + env(safe-area-inset-bottom)); }
      .rc-thumb-bar { display: flex; position: fixed; z-index: 15; inset-inline: 0; inset-block-end: 0; padding: 4px 2px calc(4px + env(safe-area-inset-bottom)); background: var(--rc-surface-raised); border-block-start: 1px solid var(--rc-border); box-shadow: 0 -4px 16px rgb(23 33 43 / 0.06); }
      .rc-thumb-bar a { display: grid; flex: 1 1 auto; justify-items: center; align-content: center; gap: 2px; min-inline-size: 0; min-block-size: 52px; padding-inline: 3px; border-radius: var(--rc-radius); color: var(--rc-text-muted); font-size: var(--rc-text-xs); font-weight: 600; letter-spacing: -0.02em; line-height: 1.2; text-align: center; text-decoration: none; }
      .rc-thumb-bar a.active { color: var(--rc-brand-strong); } .rc-thumb-bar rc-icon { box-sizing: content-box; padding: 2px var(--rc-space-3); border-radius: var(--rc-radius-pill); font-size: var(--rc-text-md); } .rc-thumb-bar a.active rc-icon { background: var(--rc-brand-soft); }
      .rc-thumb-bar a:focus-visible { outline-offset: -3px; }
    }
    @media print { :host { display: block; } header, #rc-nav, .rc-thumb-bar, .skip { display: none; } main { padding: 0; } }
  `,
})
export class Shell {
  /** A language-file key, or the clinic's own name. */
  readonly area = input<Live<string | undefined>>();
  readonly nav = input<Live<readonly NavItem[]>>([]);
  /** Address of the website that the logo opens, beside the work. Without one it leads to the first page. */
  readonly site = input<Live<string | null>>(null);
  protected readonly siteNow = computed(() => now(this.site()));
  private readonly router = inject(Router);
  /** The area's own buttons in the header, such as a search. */
  readonly tools = input<Type<unknown>>();
  /** What the area says above every page. */
  readonly notices = input<Type<unknown>>();
  protected readonly areaNow = computed(() => now(this.area()) ?? '');
  protected readonly navNow = computed(() => now(this.nav()));
  protected readonly thumb = computed(() => this.navNow().filter((n) => n.thumb).slice(0, 5));
  protected readonly auth = inject(AREA_AUTH, { optional: true });
  /** The menu over the page, on a phone and a tablet. */
  protected readonly open = signal(false);
  /** The menu beside the page is closed to its icons. This computer remembers it. */
  private readonly narrow = signal(localStorage.getItem(KEY) === '1');
  private readonly phone = media('(max-width: 600px)');
  private readonly small = media('(max-width: 1024px)');
  protected readonly rail = computed(() => !this.phone() && (this.small() || this.narrow()));
  protected readonly shown = computed(() => (this.small() ? this.open() : !this.narrow()));
  protected readonly label = computed(() => (this.shown() ? 'app.closeMenu' : this.phone() ? 'app.menu' : 'app.openMenu'));
  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');
  private readonly menu = viewChild.required<ElementRef<HTMLElement>>('menu');

  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe((e) => {
      if (e instanceof NavigationEnd) this.open.set(false);
    });
  }
  protected toggle(): void {
    if (this.small()) return this.open.set(!this.open());
    this.narrow.set(!this.narrow());
    localStorage.setItem(KEY, this.narrow() ? '1' : '0');
  }
  protected home(event: MouseEvent): void {
    if (this.siteNow() || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    void this.router.navigateByUrl(this.auth?.base || '/');
  }
  protected closeMenu(): void {
    if (!this.open()) return;
    this.open.set(false);
    this.menu().nativeElement.focus();
  }
  /** With <base href="/">, a plain #main link would leave the page. */
  protected skip(event: Event): void {
    event.preventDefault();
    this.main().nativeElement.focus();
  }
}
