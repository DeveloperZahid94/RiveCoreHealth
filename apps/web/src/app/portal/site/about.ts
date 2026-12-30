import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslatePipe } from '@rivecore/web-core';
import { initials } from '../portal-text';
import { PortalStore } from '../portal.store';

/** "About us" (docs 5.11): the clinic's words and picture beside a few facts, which come from its own data only. On both designs. */
@Component({
  selector: 'rc-site-about',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.clinic(); as c) {
      <section [class.bare]="!picture() && plain()" aria-labelledby="about-title">
        @if (picture() || !plain()) {
          <div class="look"><div class="frame">@if (picture(); as p) {<img class="own" [src]="store.picture(p)" [alt]="c.site.alts[p] ?? ''" loading="lazy" />} @else {<img src="/c/site/pair.webp" alt="" width="180" height="210" loading="lazy" />}</div>
            @if (c.practitioners.length && team()) {
              <a class="people" [href]="store.base() + '#team'" (click)="meet.emit($event)"><span class="faces" aria-hidden="true">@for (p of c.practitioners.slice(0, 4); track p.id) {@if (p.hasPhoto) {<img [src]="store.photo(p.id)" alt="" loading="lazy" />} @else {<span>{{ short(p.name) }}</span>}}</span>{{ 'portal.site.meetTeam' | t }}</a>
            }</div>
        }
        <div class="words">
          @if (!plain()) {<p class="over">{{ 'portal.site.navAbout' | t }}</p>}
          <h2 id="about-title">{{ c.site.texts.aboutTitle || ((plain() ? 'portal.site.navAbout' : 'portal.site.about') | t) }}</h2>
          @if (c.site.texts.aboutText || !plain()) {<p class="text">{{ c.site.texts.aboutText || ('portal.site.aboutText' | t) }}</p>}
          @if (facts().length) {<dl>@for (f of facts(); track f.label) {<div><dt>{{ f.label | t: { n: f.of } }}</dt><dd>{{ f.n }}</dd></div>}</dl>}
        </div>
      </section>
    }
  `,
  styleUrl: './about.scss',
})
export class SiteAbout {
  /** The simple design: a card, without drawings. */
  readonly plain = input(false);
  /** The page has the part "Team". */
  readonly team = input(false);
  readonly meet = output<Event>();
  protected readonly store = inject(PortalStore);
  protected readonly short = initials;
  protected readonly picture = computed(() => this.store.clinic()?.site.pictures['about']);
  protected readonly facts = computed(() => {
    const c = this.store.clinic();
    if (!c) return [];
    const days = new Set(c.branches.flatMap((b) => b.hours.map((h) => h.weekday))).size;
    return [
      { n: c.reviews.average ?? 0, of: c.reviews.count, label: 'portal.site.factReviews', show: c.reviews.count > 0 },
      { n: c.services.length, of: 0, label: 'portal.site.factTreatments', show: c.services.length > 2 },
      { n: c.practitioners.length, of: 0, label: 'portal.site.factPeople', show: c.practitioners.length > 1 },
      { n: days, of: 0, label: 'portal.site.factDays', show: days > 1 },
      { n: c.branches.length, of: 0, label: 'portal.site.factPlaces', show: c.branches.length > 1 },
    ].filter((f) => f.show).slice(0, 4);
  });
}
