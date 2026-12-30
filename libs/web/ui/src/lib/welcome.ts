import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Icon, type IconName } from './icon';
import { ModeButton } from './mode-button';

/**
 * The page before signing in: a stage with the clinic's name and picture, and beside it the form.
 * On a phone the stage is a band on top and the form lies over it like a sheet.
 *
 * <rc-welcome heading="…" [points]="[…]" [drawing]="false">
 *   <a welcomeBrand>…</a> <img welcomeArt …/> <h1>Sign in</h1> …
 * </rc-welcome>
 *
 * Its colours are those of the side navigation. A page sets --welcome-* for others.
 */
@Component({
  selector: 'rc-welcome',
  imports: [Icon, ModeButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="stage">
      <rc-mode-button class="mode" />
      <div class="brand"><ng-content select="[welcomeBrand]" /></div>
      <div class="art">
        @if (drawing()) {
          <svg viewBox="0 0 400 400" aria-hidden="true">
            <circle cx="200" cy="200" r="190" opacity=".18" /><circle cx="200" cy="200" r="150" opacity=".3" /><circle cx="200" cy="200" r="110" class="disc" />
            <path class="cross" d="M178 132h44a8 8 0 0 1 8 8v30h30a8 8 0 0 1 8 8v44a8 8 0 0 1-8 8h-30v30a8 8 0 0 1-8 8h-44a8 8 0 0 1-8-8v-30h-30a8 8 0 0 1-8-8v-44a8 8 0 0 1 8-8h30v-30a8 8 0 0 1 8-8Z" />
            <path class="beat" d="M10 200h112l16-34 26 78 30-108 24 92 14-28h158" />
          </svg>
        }
        <ng-content select="[welcomeArt]" />
      </div>
      <div class="words">
        <p class="title">{{ heading() }}</p>
        @if (points().length) {<ul>@for (p of points(); track p.text) {<li><rc-icon [name]="p.icon" />{{ p.text }}</li>}</ul>}
      </div>
    </div>
    <div class="side"><div class="sheet rc-stack"><ng-content /></div></div>
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(26rem, 1fr); min-block-size: 100dvh; background: var(--rc-surface-raised);
      --ink: var(--welcome-ink, var(--rc-side-strong)); --accent: var(--welcome-accent, var(--rc-side-accent)); }
    .stage { position: sticky; inset-block-start: 0; display: grid; grid-template-rows: auto minmax(0, 1fr) auto; gap: var(--rc-space-4); block-size: 100dvh; padding: clamp(1.5rem, 3vw, 3rem); overflow: hidden; color: var(--ink);
      background: var(--welcome-ground, radial-gradient(60% 50% at 55% 45%, var(--rc-side-raised), transparent), linear-gradient(150deg, var(--rc-side), color-mix(in srgb, var(--rc-side) 82%, black))); }
    .brand { min-inline-size: 0; padding-inline-end: 48px; } .mode { position: absolute; z-index: 2; inset: clamp(1rem, 3vw, 3rem) clamp(0.75rem, 3vw, 3rem) auto auto; }
    .art { position: relative; display: grid; place-items: center; min-block-size: 0; animation: arrive 700ms var(--rc-ease) both; }
    .art svg { position: absolute; inset: 0; inline-size: min(100%, 26rem); block-size: 100%; margin-inline: auto; overflow: visible; fill: none; stroke: var(--accent); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
    .disc { fill: var(--accent); fill-opacity: 0.08; stroke-opacity: 0.45; } .cross { fill: var(--accent); fill-opacity: 0.16; stroke-opacity: 0.5; } .beat { stroke: var(--ink); stroke-width: 3; }
    .words { display: grid; gap: var(--rc-space-6); }
    .title { max-inline-size: 22ch; margin: 0; font-size: clamp(1.75rem, 1rem + 2vw, 2.75rem); font-weight: 300; line-height: 1.12; letter-spacing: -0.02em; text-wrap: balance; }
    ul { display: flex; flex-wrap: wrap; gap: var(--rc-space-3); margin: 0; padding: 0; list-style: none; }
    li { display: inline-flex; align-items: center; gap: var(--rc-space-2); padding: var(--rc-space-2) var(--rc-space-4); border: 1px solid color-mix(in srgb, var(--ink) 18%, transparent); border-radius: var(--rc-radius-pill); background: color-mix(in srgb, var(--welcome-glass, var(--ink)) var(--welcome-glass-part, 7%), transparent); font-size: var(--rc-text-sm); }
    li rc-icon { color: var(--accent); }
    .side { display: grid; align-content: safe center; justify-items: center; padding: var(--rc-space-8) clamp(1.5rem, 4vw, 4rem); }
    .sheet { inline-size: min(26rem, 100%); animation: rise 450ms var(--rc-ease) both; }
    @keyframes arrive { from { opacity: 0; transform: scale(0.95); } }
    @keyframes rise { from { transform: translateY(14px); } }
    @media (min-width: 901px) and (max-height: 680px) { ul { display: none; } }
    @media (max-width: 900px) {
      :host { grid-template: auto 1fr / minmax(0, 1fr); }
      .stage { position: relative; grid-template: auto 1fr / minmax(0, 1fr) minmax(0, 0.9fr); gap: var(--rc-space-3); block-size: clamp(190px, 32svh, 320px); padding: var(--rc-space-4) var(--rc-space-4) calc(var(--rc-space-8) + var(--rc-space-2)); }
      .mode { inset: var(--rc-space-3) var(--rc-space-3) auto auto; } .brand { z-index: 1; grid-area: 1 / 1; padding: 0; } .art { grid-area: 1 / 2 / 3 / 3; } .words { grid-area: 2 / 1; align-self: end; } .title { font-size: clamp(1.15rem, 0.7rem + 2.4vw, 2rem); font-weight: 400; } ul { display: none; }
      .side { z-index: 1; align-content: start; margin-block-start: calc(-1 * var(--rc-space-6)); padding: var(--rc-space-6) var(--rc-space-4) calc(var(--rc-space-8) + env(safe-area-inset-bottom)); border-radius: 24px 24px 0 0; background: var(--rc-surface-raised); }
    }
    @media (prefers-reduced-motion: reduce) { .art, .sheet { animation: none; } }
    @media print { .stage { display: none; } }
  `,
})
export class Welcome {
  /** Words on the stage. The page's own heading stands with the form. */
  readonly heading = input.required<string>();
  readonly points = input<readonly { icon: IconName; text: string }[]>([]);
  /** The neutral drawing, for a page that brings no picture. */
  readonly drawing = input(true);
}
