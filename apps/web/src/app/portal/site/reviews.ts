import { ChangeDetectionStrategy, Component, computed, inject, LOCALE_ID, signal } from '@angular/core';
import { Stars } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { PortalStore } from '../portal.store';

/** What patients wrote, on both designs of the website (docs 5.12). Only what the clinic allowed gets here. */
@Component({
  selector: 'rc-site-reviews',
  imports: [Stars, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.clinic()?.reviews; as r) {
      <section aria-labelledby="reviews-title"><h2 id="reviews-title">{{ 'portal.reviews.title' | t }}</h2>
        <p class="sum"><rc-stars [value]="r.average ?? 0" /> <strong>{{ 'portal.reviews.count' | t: { average: r.average ?? 0, n: r.count } }}</strong></p>
        <ul>@for (x of shown(); track $index) {<li><rc-stars [value]="x.stars" /><blockquote>{{ x.comment }}</blockquote><p class="by"><strong>{{ x.name ?? ('portal.reviews.aPatient' | t) }}</strong>, {{ month(x.month) }}</p>
          @if (x.reply) {<p class="reply"><strong>{{ store.clinic()?.name }}</strong><br />{{ x.reply }}</p>}</li>}</ul>
        @if (shown().length < r.items.length) {<button type="button" class="rc-btn" (click)="all.set(true)">{{ 'portal.reviews.more' | t }}</button>}
        <p class="rules">{{ 'portal.reviews.rules' | t }}</p>
      </section>
    }
  `,
  styles: `
    :host { display: block; } section { display: grid; justify-items: center; gap: var(--rc-space-4); max-inline-size: 72rem; margin-inline: auto; padding: var(--rc-reviews-space, var(--rc-space-12) var(--rc-space-4)); text-align: center; } :host(.rc-card) section { padding: 0; } h2 { font-size: clamp(1.75rem, 1.2rem + 2.2vw, 3rem); font-weight: 500; letter-spacing: -0.03em; line-height: 1.17; } :host(.rc-card) h2 { font-size: var(--rc-text-lg); font-weight: 600; letter-spacing: 0; } p { margin: 0; }
    .sum { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: var(--rc-space-2); } ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: var(--rc-space-4); inline-size: 100%; margin: 0; padding: 0; list-style: none; text-align: start; }
    li { display: grid; align-content: start; gap: var(--rc-space-3); padding: var(--rc-space-6); border: 1px solid var(--site-edge, var(--rc-border)); border-radius: var(--rc-radius-card); background: var(--site-glass, var(--rc-surface-raised)); box-shadow: var(--site-lift, none); } blockquote { margin: 0; white-space: pre-line; overflow-wrap: anywhere; } .by, .rules { color: var(--rc-text-muted); font-size: var(--rc-text-sm); } .reply { padding-inline-start: var(--rc-space-3); border-inline-start: 3px solid var(--rc-brand); font-size: var(--rc-text-sm); white-space: pre-line; overflow-wrap: anywhere; }
  `,
})
export class SiteReviews {
  protected readonly store = inject(PortalStore);
  private readonly names = new Intl.DateTimeFormat(inject(LOCALE_ID), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  protected readonly all = signal(false);
  protected readonly shown = computed(() => { const items = this.store.clinic()?.reviews.items ?? []; return this.all() ? items : items.slice(0, 6); });
  protected month = (m: string) => this.names.format(new Date(`${m}-01T00:00:00Z`));
}
