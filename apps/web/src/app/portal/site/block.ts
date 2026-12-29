import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { SiteBlock } from '@rivecore/contracts';
import { PortalStore } from '../portal.store';

/** A part that the clinic made itself (docs 5.11): text with a picture, a gallery, questions with answers. In both designs. */
@Component({
  selector: 'rc-site-block',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let b = block();
    <section [class]="b.kind" [class.turned]="turned()" [class.alone]="!b.pictures.length" [attr.aria-labelledby]="b.title ? b.id : null">
      @if (b.kind === 'story') {
        @if (b.pictures[0]; as p) {<img [src]="store.picture(p)" [alt]="alts()[p] ?? ''" loading="lazy" />}
        <div>@if (b.title) {<h2 [id]="b.id">{{ b.title }}</h2>}@if (b.text) {<p class="text">{{ b.text }}</p>}</div>
      } @else {
        @if (b.title) {<h2 [id]="b.id">{{ b.title }}</h2>}@if (b.text) {<p class="text">{{ b.text }}</p>}
        @if (b.kind === 'gallery') {<ul>@for (p of b.pictures; track p) {<li><figure><img [src]="store.picture(p)" [alt]="alts()[p] ?? ''" loading="lazy" />@if (alts()[p]; as a) {<figcaption aria-hidden="true">{{ a }}</figcaption>}</figure></li>}</ul>}
        @else {<div class="answers">@for (q of b.items; track $index) {<details><summary>{{ q.title }}</summary><p class="text">{{ q.text }}</p></details>}</div>}
      }
    </section>
  `,
  styles: `
    :host { display: block; } h2, p, ul, figure { margin: 0; } ul { padding: 0; list-style: none; }
    section { display: grid; gap: var(--rc-space-6); padding: clamp(3rem, 7vw, 6rem) max(1.25rem, calc((100vw - 1200px) / 2)); background: var(--rc-surface-raised); } h2 { font-size: clamp(1.75rem, 1.2rem + 2.2vw, 2.75rem); font-weight: 300; line-height: 1.15; letter-spacing: -0.02em; text-wrap: balance; overflow-wrap: anywhere; }
    .text { color: var(--rc-text-muted); font-size: 1.05rem; line-height: 1.7; white-space: pre-line; overflow-wrap: anywhere; }
    .story { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: center; gap: clamp(1.5rem, 5vw, 4.5rem); } .story div { display: grid; gap: var(--rc-space-4); } .story img { inline-size: 100%; block-size: auto; max-block-size: 34rem; border-radius: 26px; object-fit: cover; box-shadow: var(--rc-shadow-2); } .turned img { order: 1; } .story.alone { grid-template-columns: minmax(0, 46rem); justify-content: center; }
    .gallery, .faq { background: var(--rc-surface); } .gallery > h2, .faq > h2, .gallery > .text, .faq > .text { max-inline-size: 46rem; margin-inline: auto; text-align: center; }
    .gallery ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: var(--rc-space-4); }
    figure { position: relative; overflow: hidden; block-size: 100%; border-radius: 20px; background: var(--rc-surface-sunken); } figure img { display: block; inline-size: 100%; block-size: 100%; aspect-ratio: 4 / 3; object-fit: cover; transition: scale 500ms var(--rc-ease); } figure:hover img { scale: 1.04; } figcaption { position: absolute; inset: auto 0 0; padding: 2.5rem var(--rc-space-4) var(--rc-space-3); background: linear-gradient(transparent, rgb(0 0 0 / 0.72)); color: #fff; font-size: var(--rc-text-sm); font-weight: 600; }
    .answers { display: grid; gap: var(--rc-space-3); inline-size: min(100%, 50rem); margin-inline: auto; } details { border: 1px solid var(--rc-border); border-radius: 18px; background: var(--rc-surface-raised); } summary { display: flex; align-items: center; justify-content: space-between; gap: var(--rc-space-3); min-block-size: 56px; padding: var(--rc-space-3) var(--rc-space-6); font-size: 1.05rem; font-weight: 600; cursor: pointer; list-style: none; } summary::-webkit-details-marker { display: none; } summary::after { flex: none; color: var(--rc-brand-strong); font-size: 1.5rem; font-weight: 300; content: '+' / ''; } details[open] summary::after { content: '–' / ''; } details .text { padding: 0 var(--rc-space-6) var(--rc-space-6); }
    :host(.plain) section { padding: var(--rc-space-6); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); } :host(.plain) h2 { font-size: var(--rc-text-lg); font-weight: 600; letter-spacing: 0; } :host(.plain) .gallery > *, :host(.plain) .faq > * { margin-inline: 0; text-align: start; } :host(.plain) img { border-radius: var(--rc-radius); }
    @media (max-width: 760px) { .story { grid-template-columns: minmax(0, 1fr); } .turned img { order: 0; } }
    @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
  `,
})
export class SiteBlockView {
  readonly block = input.required<SiteBlock>();
  /** The picture on the other side. */
  readonly turned = input(false);
  protected readonly store = inject(PortalStore);
  protected readonly alts = computed(() => this.store.clinic()?.site.alts ?? {});
}
