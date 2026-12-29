import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { type Params, RouterLink } from '@angular/router';
import { Icon, type IconName } from './icon';

/** One figure with its name, in a `ul.rc-stats`. With a link it opens where the figure comes from. */
@Component({
  selector: 'rc-stat',
  imports: [Icon, NgTemplateOutlet, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (link(); as to) {<a class="rc-card" [class]="tone()" [routerLink]="to" [queryParams]="query()"><ng-container [ngTemplateOutlet]="body" /></a>}
    @else {<div class="rc-card" [class]="tone()"><ng-container [ngTemplateOutlet]="body" /></div>}
    <ng-template #body><span class="icon"><rc-icon [name]="icon()" /></span><span class="text"><strong>{{ value() }}</strong>&ngsp;<span>{{ label() }}</span></span></ng-template>
  `,
  styles: `
    :host { display: block; container-type: inline-size; block-size: 100%; }
    .rc-card { display: flex; align-items: center; gap: var(--rc-space-3); block-size: 100%; padding: var(--rc-space-4); color: var(--rc-text-muted); text-decoration: none; transition: border-color var(--rc-duration) var(--rc-ease), box-shadow var(--rc-duration) var(--rc-ease); }
    a.rc-card:hover { border-color: var(--rc-brand); box-shadow: var(--rc-shadow-2); }
    .text { min-inline-size: 0; } .text span { display: block; line-height: 1.3; }
    strong { display: block; color: var(--rc-text); font-size: var(--rc-text-xl); line-height: 1.2; letter-spacing: -0.02em; overflow-wrap: anywhere; }
    .icon { display: grid; flex: none; place-items: center; inline-size: 2.5rem; block-size: 2.5rem; border-radius: 10px; background: var(--rc-surface-sunken); color: var(--rc-text-muted); }
    .brand .icon { background: var(--rc-brand-soft); color: var(--rc-brand-strong); }
    .success .icon { background: var(--rc-success-soft); color: var(--rc-success); }
    .warning .icon { background: var(--rc-warning-soft); color: var(--rc-warning); }
    .danger .icon { background: var(--rc-danger-soft); color: var(--rc-danger); }
    .info .icon { background: var(--rc-info-soft); color: var(--rc-info); }
    @media (max-width: 600px) { .rc-card { gap: var(--rc-space-2); padding: var(--rc-space-3); } .icon { inline-size: 2rem; block-size: 2rem; } strong { font-size: clamp(0.95rem, 10cqi, var(--rc-text-lg)); } } /* an amount stays on one line in half a phone */
  `,
})
export class Stat {
  readonly value = input.required<string | number | null>();
  readonly label = input.required<string>();
  readonly icon = input.required<IconName>();
  readonly tone = input<'brand' | 'success' | 'warning' | 'danger' | 'info' | 'plain'>('plain');
  readonly link = input<string>();
  readonly query = input<Params>();
}
