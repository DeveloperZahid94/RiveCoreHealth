import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, type ElementRef, inject, input, signal, type Type, viewChild } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AREA_AUTH, TranslatePipe } from '@rivecore/web-core';
import { Icon, type IconName } from './icon';
import { IdleDialog } from './idle-dialog';

export interface NavItem {
  /** Language-file key. */
  label: string;
  link: string;
  icon: IconName;
  /** Highlight only on this very address (the area's home page). */
  exact?: boolean;
}

/** A value, or a signal that follows changes, such as a new clinic name. */
type Live<T> = T | (() => T);
const now = <T>(v: Live<T>): T => (typeof v === 'function' ? (v as () => T)() : v);

/** Frame of the staff and platform areas: side navigation, a drawer on small screens. Inputs come from route data. */
@Component({
  selector: 'rc-shell',
  imports: [Icon, IdleDialog, NgComponentOutlet, RouterLink, RouterLinkActive, RouterOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'closeMenu()' },
  template: `
    <a class="skip" href="#main" (click)="skip($event)">{{ 'app.skip' | t }}</a>
    <header>
      <button #menu type="button" class="rc-btn rc-btn-quiet rc-btn-icon" aria-controls="rc-nav" [attr.aria-expanded]="open()"
              [attr.aria-label]="(open() ? 'app.closeMenu' : 'app.menu') | t" (click)="open.set(!open())">
        <rc-icon [name]="open() ? 'close' : 'menu'" />
      </button>
      <strong>{{ 'app.name' | t }}</strong><span class="area">{{ areaNow() | t }}</span>
      @if (tools(); as t) {<div class="tools"><ng-container *ngComponentOutlet="t" /></div>}
      @if (auth && auth.session(); as s) {
        <a class="rc-btn rc-btn-quiet person" [routerLink]="auth.base + '/account'" [attr.aria-label]="'app.account' | t: { name: s.user.fullName }">
          <rc-icon name="user" /><span>{{ s.user.fullName }}</span></a>
        <button type="button" class="rc-btn rc-btn-quiet" (click)="auth.signOut()"><rc-icon name="signOut" /><span>{{ 'app.signOut' | t }}</span></button>
      }
    </header>
    <nav id="rc-nav" [class.open]="open()" [attr.aria-label]="'app.mainNav' | t">
      @for (item of navNow(); track item.link) {
        <a [routerLink]="item.link" routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: !!item.exact }">
          <rc-icon [name]="item.icon" />{{ item.label | t }}
        </a>
      }
    </nav>
    <main #main id="main" tabindex="-1">@if (notices(); as n) {<ng-container *ngComponentOutlet="n" />}<router-outlet /></main>
    <rc-idle-dialog />
  `,
  styles: `
    :host { display: grid; grid-template: 'head head' auto 'nav main' 1fr / var(--rc-nav-width) minmax(0, 1fr); min-block-size: 100dvh; }
    header { grid-area: head; display: flex; align-items: center; gap: var(--rc-space-3); min-block-size: 56px; padding-inline: var(--rc-space-4); background: var(--rc-surface-raised); border-block-end: 1px solid var(--rc-border); }
    .area { overflow: hidden; color: var(--rc-text-muted); text-overflow: ellipsis; white-space: nowrap; }
    .tools { flex: none; margin-inline-start: auto; }
    .person { margin-inline-start: auto; min-inline-size: 0; }
    .tools + .person { margin-inline-start: 0; }
    .person span { overflow: hidden; max-inline-size: 16ch; text-overflow: ellipsis; white-space: nowrap; }
    header .rc-btn-icon { display: none; }
    nav { grid-area: nav; display: grid; align-content: start; gap: var(--rc-space-1); padding: var(--rc-space-3); background: var(--rc-surface-raised); border-inline-end: 1px solid var(--rc-border); }
    nav a { display: flex; align-items: center; gap: var(--rc-space-3); min-block-size: var(--rc-target); padding-inline: var(--rc-space-3); border-radius: var(--rc-radius); color: var(--rc-text); font-weight: 550; text-decoration: none; }
    nav a:hover { background: var(--rc-surface-sunken); }
    nav a.active { background: var(--rc-brand-soft); color: var(--rc-brand-strong); }
    main { grid-area: main; padding: var(--rc-space-6); outline: none; }
    .skip { position: absolute; inset-inline-start: var(--rc-space-4); inset-block-start: -100px; z-index: 50; padding: var(--rc-space-3); background: var(--rc-surface-raised); }
    .skip:focus { inset-block-start: var(--rc-space-2); }
    @media print { :host { display: block; } header, nav, .skip { display: none; } main { padding: 0; } }
    @media (max-width: 1024px) {
      :host { grid-template: 'head' auto 'main' 1fr / minmax(0, 1fr); position: relative; }
      header .rc-btn-icon { display: inline-flex; }
      nav { display: none; position: absolute; z-index: 20; inset-block: 56px 0; inset-inline-start: 0; inline-size: var(--rc-nav-width); box-shadow: var(--rc-shadow-3); }
      nav.open { display: grid; }
      main { padding: var(--rc-space-4); }
    }
    @media (max-width: 600px) {
      header { gap: 0; padding-inline: var(--rc-space-2); }
      .area { display: none; }
      header .rc-btn:not(.rc-btn-icon) { inline-size: var(--rc-target); padding: 0; }
      header .rc-btn span { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    }
  `,
})
export class Shell {
  /** A language-file key, or the clinic's own name. */
  readonly area = input<Live<string | undefined>>();
  readonly nav = input<Live<readonly NavItem[]>>([]);
  /** The area's own buttons in the header, such as a search. */
  readonly tools = input<Type<unknown>>();
  /** What the area says above every page. */
  readonly notices = input<Type<unknown>>();
  protected readonly areaNow = computed(() => now(this.area()) ?? '');
  protected readonly navNow = computed(() => now(this.nav()));
  protected readonly auth = inject(AREA_AUTH, { optional: true });
  protected readonly open = signal(false);
  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');
  private readonly menu = viewChild.required<ElementRef<HTMLElement>>('menu');

  constructor() {
    inject(Router).events.pipe(takeUntilDestroyed()).subscribe((e) => {
      if (e instanceof NavigationEnd) this.open.set(false);
    });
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
