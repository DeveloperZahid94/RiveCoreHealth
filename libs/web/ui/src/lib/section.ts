import { afterRenderEffect, ChangeDetectionStrategy, Component, computed, type ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { TranslatePipe } from '@rivecore/web-core';
import { Icon } from './icon';

export interface SectionGroup {
  /** Language-file keys. */
  label: string;
  pages: readonly { label: string; link: string }[];
}

/**
 * A section with many pages, such as Settings: their names in groups beside the page.
 * On small screens one button shows where you are and opens the list. The page itself goes inside.
 */
@Component({
  selector: 'rc-section',
  imports: [Icon, RouterLink, RouterLinkActive, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'close()' },
  template: `
    <nav [class.open]="open()" [attr.aria-label]="label() | t">
      <button #button type="button" class="rc-btn" aria-controls="rc-section-list" [attr.aria-expanded]="open()" (click)="open.set(!open())"><span><span class="rc-muted">{{ label() | t }}</span>&ngsp;<strong>{{ here() | t }}</strong></span><rc-icon name="chevron" /></button>
      <div #list id="rc-section-list" class="list">
        @for (g of shown(); track g.label) {
          <div class="group"><p>{{ g.label | t }}</p>
            @for (p of g.pages; track p.link) {<a [routerLink]="p.link" routerLinkActive="active" ariaCurrentWhenActive="page">{{ p.label | t }}</a>}</div>
        }
      </div>
    </nav>
    <div class="page"><ng-content /></div>
  `,
  styles: `
    :host { display: block; }
    .page { min-inline-size: 0; }
    nav { position: relative; margin-block-end: var(--rc-space-4); }
    button { justify-content: space-between; inline-size: 100%; } button > span { min-inline-size: 0; text-align: start; overflow-wrap: anywhere; } button .rc-muted { margin-inline-end: var(--rc-space-1); font-weight: 500; }
    button rc-icon { transition: rotate var(--rc-duration) var(--rc-ease); } .open button rc-icon { rotate: 180deg; }
    .list { display: none; position: absolute; z-index: 8; inset-block-start: calc(100% + var(--rc-space-1)); inset-inline: 0; grid-template-columns: repeat(auto-fill, minmax(min(100%, 13rem), 1fr)); gap: var(--rc-space-3); max-block-size: 70dvh; overflow-y: auto; padding: var(--rc-space-3); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); box-shadow: var(--rc-shadow-3); }
    .open .list { display: grid; }
    p { padding: var(--rc-space-1) var(--rc-space-3); color: var(--rc-text-muted); font-size: var(--rc-text-xs); font-weight: 600; }
    a { display: flex; align-items: center; min-block-size: var(--rc-target); padding-inline: var(--rc-space-3); border-radius: var(--rc-radius); color: var(--rc-text); font-weight: 500; text-decoration: none; }
    a:hover { background: var(--rc-surface-sunken); } a.active { background: var(--rc-brand-soft); color: var(--rc-brand-strong); font-weight: 650; }
    a:focus-visible { outline-offset: -3px; }
    @media (min-width: 1180px) {
      :host { display: grid; grid-template-columns: 13.5rem minmax(0, 1fr); align-items: start; gap: var(--rc-space-8); }
      nav { position: sticky; inset-block-start: calc(var(--rc-head) + var(--rc-space-4)); margin: 0; }
      button { display: none; }
      .list, .open .list { display: grid; position: static; grid-template-columns: minmax(0, 1fr); gap: var(--rc-space-3); max-block-size: calc(100dvh - var(--rc-head) - 2 * var(--rc-space-4)); padding: 0; border: 0; border-radius: 0; background: none; box-shadow: none; }
      a { min-block-size: 34px; }
    }
    @media print { :host { display: block; } nav { display: none; } }
  `,
})
export class Section {
  readonly label = input.required<string>();
  /** A group without pages is left out: hidden, not disabled, for roles that cannot use it. */
  readonly groups = input.required<readonly SectionGroup[]>();
  protected readonly shown = computed(() => this.groups().filter((g) => g.pages.length));
  protected readonly open = signal(false);
  private readonly router = inject(Router);
  private readonly url = signal(this.router.url);
  private readonly button = viewChild.required<ElementRef<HTMLElement>>('button');
  private readonly list = viewChild.required<ElementRef<HTMLElement>>('list');
  protected readonly here = computed(() => {
    const path = this.url().split(/[?#]/)[0];
    return this.groups().flatMap((g) => g.pages).find((p) => path === p.link || path.startsWith(`${p.link}/`))?.label ?? this.label();
  });

  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe((e) => {
      if (!(e instanceof NavigationEnd)) return;
      this.url.set(e.urlAfterRedirects);
      this.open.set(false);
    });
    // The list scrolls until the open page is in sight; the page itself does not move.
    afterRenderEffect(() => {
      this.url();
      this.open();
      const list = this.list().nativeElement, at = this.shown().flatMap((g) => g.pages).findIndex((p) => p.label === this.here()), link = list.querySelectorAll('a')[at];
      if (link) list.scrollTop += link.getBoundingClientRect().top - list.getBoundingClientRect().top - (list.clientHeight - link.offsetHeight) / 2;
    });
  }
  protected close(): void {
    if (!this.open()) return;
    this.open.set(false);
    this.button().nativeElement.focus();
  }
}
