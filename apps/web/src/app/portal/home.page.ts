import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PublicBranch } from '@rivecore/contracts';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe, mapLink, MoneyPipe } from './portal-text';
import { PortalStore } from './portal.store';

const WEEK = ['app.day.monday', 'app.day.tuesday', 'app.day.wednesday', 'app.day.thursday', 'app.day.friday', 'app.day.saturday', 'app.day.sunday'];

/** A clinic's public page (PP-1). */
@Component({
  selector: 'rc-portal-home-page',
  imports: [DayPipe, Icon, MoneyPipe, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.clinic(); as c) {
      <div class="rc-stack page">
        <section class="hero rc-stack">
          <h1>{{ c.name }}</h1>
          @if (c.booking) {
            <a class="rc-btn rc-btn-primary book" [routerLink]="store.base() + '/book'"><rc-icon name="calendar" />{{ 'portal.book' | t }}</a>
          } @else {<p>{{ 'portal.callToBook' | t }}</p>}
          @if (c.phone) {<a class="rc-btn" [href]="'tel:' + c.phone"><rc-icon name="phone" />{{ 'portal.call' | t: { phone: c.phone } }}</a>}
        </section>
        @if (c.services.length) {
          <section class="rc-card rc-stack" aria-labelledby="services">
            <h2 id="services">{{ 'portal.services' | t }}</h2>
            <ul class="plain">@for (s of listed(); track s.id) {
              <li class="line"><span><strong>{{ s.name }}</strong><br /><span class="rc-muted">{{ 'portal.minutes' | t: { n: s.durationMin } }}@if (s.price) { · {{ s.price | money }}}</span></span>
                @if (c.booking) {<a class="rc-btn" [routerLink]="store.base() + '/book'" [queryParams]="{ service: s.id }" [attr.aria-label]="'portal.bookThis' | t: { name: s.name }">{{ 'portal.bookShort' | t }}</a>}</li>
            }</ul>
            @if (listed().length < c.services.length) {<div><button type="button" class="rc-btn" (click)="all.set(true)">{{ 'portal.allServices' | t: { n: c.services.length } }}</button></div>}
          </section>
        }
        @if (c.practitioners.length) {
          <section class="rc-card rc-stack" aria-labelledby="people">
            <h2 id="people">{{ 'portal.people' | t }}</h2>
            <ul class="plain">@for (p of c.practitioners; track p.id) {
              <li class="line person">@if (p.hasPhoto) {<img [src]="store.photo(p.id)" alt="" loading="lazy" />} @else {<span class="face"><rc-icon name="user" /></span>}
                <span class="grow"><strong>{{ p.name }}</strong>@if (p.specialties.length) {<br /><span class="rc-muted">{{ p.specialties.join(', ') }}</span>}@if (p.about) {<br />{{ p.about }}}</span>
                @if (c.booking && offers().has(p.id)) {<a class="rc-btn" [routerLink]="store.base() + '/book'" [queryParams]="{ with: p.id }" [attr.aria-label]="'portal.bookWith' | t: { name: p.name }">{{ 'portal.bookShort' | t }}</a>}</li>
            }</ul>
          </section>
        }
        @for (b of places(); track b.id) {
          <section class="rc-card rc-stack" [attr.aria-labelledby]="'b-' + b.id">
            <h2 [id]="'b-' + b.id">{{ c.branches.length > 1 ? b.name : ('portal.findUs' | t) }}</h2>
            @if (b.address) {<p class="address">{{ b.address }}</p>}
            <p class="rc-row">
              @if (b.address) {<a class="rc-btn" [href]="map(b.address)" target="_blank" rel="noopener noreferrer"><rc-icon name="pin" />{{ 'portal.directions' | t }}</a>}
              @if (b.phone) {<a class="rc-btn" [href]="'tel:' + b.phone"><rc-icon name="phone" />{{ b.phone }}</a>}
            </p>
            @if (b.hours.length) {
              <h3>{{ 'portal.hours' | t }}</h3>
              <dl class="hours">@for (d of week(b); track d.label) {<dt>{{ d.label | t }}</dt><dd>@for (h of d.hours; track h) {<span>{{ h }}</span>} @empty {{{ 'portal.closed' | t }}}</dd>}</dl>
            }
            @if (b.holidays.length) {<p><strong>{{ 'portal.holidays' | t }}</strong>@for (h of b.holidays; track h.day) {<br />{{ h.day | day }}: {{ h.name }}}</p>}
          </section>
        }
        @if (c.booking) {
          <section class="rc-card rc-stack" aria-labelledby="policy">
            <h2 id="policy">{{ 'portal.policy' | t }}</h2>
            <p>{{ (c.approval ? 'portal.policyApproval' : 'portal.policyInstant') | t }} {{ 'portal.policyCancel' | t: { n: c.cancelHours } }}</p>
            @if (c.policy) {<p class="address">{{ c.policy }}</p>}
          </section>
        }
      </div>
    }
  `,
  styles: `
    .page { gap: var(--rc-space-6); } .hero { justify-items: start; } h1 { font-size: var(--rc-text-2xl); overflow-wrap: anywhere; } h3 { font-size: var(--rc-text-md); }
    .book { min-block-size: 52px; padding-inline: var(--rc-space-6); font-size: var(--rc-text-md); }
    .plain { display: grid; margin: 0; padding: 0; list-style: none; } .line { display: flex; align-items: center; justify-content: space-between; gap: var(--rc-space-3); padding-block: var(--rc-space-3); } .line + .line { border-block-start: 1px solid var(--rc-border); }
    .line .rc-btn { flex: none; } .grow { flex: 1; min-inline-size: 0; } .person img, .face { flex: none; inline-size: 3.5rem; block-size: 3.5rem; border-radius: 50%; object-fit: cover; } .face { display: grid; place-items: center; background: var(--rc-surface-sunken); color: var(--rc-text-muted); }
    .address { white-space: pre-line; } .hours { display: grid; grid-template-columns: auto 1fr; gap: var(--rc-space-1) var(--rc-space-6); margin: 0; } .hours dd { display: flex; flex-wrap: wrap; gap: 0 var(--rc-space-3); margin: 0; font-variant-numeric: tabular-nums; }
    @media (max-width: 600px) { .hero { justify-items: stretch; } .rc-card { padding: var(--rc-space-4); } .person { flex-wrap: wrap; } }
  `,
})
export default class HomePage {
  protected readonly store = inject(PortalStore);
  /** Hours and address come after the services: a long list starts short. */
  protected readonly all = signal(false);
  protected readonly listed = computed(() => this.store.clinic()?.services.slice(0, this.all() ? undefined : 6) ?? []);
  protected readonly offers = computed(() => new Set(this.store.clinic()?.services.flatMap((s) => s.practitionerIds)));
  /** A place with nothing to say about it is left out. */
  protected readonly places = computed(() => this.store.clinic()?.branches.filter((b, _, all) => all.length > 1 || b.address || b.phone || b.hours.length || b.holidays.length) ?? []);
  protected readonly map = mapLink;
  protected week = (b: PublicBranch) => WEEK.map((label, i) => ({ label, hours: b.hours.filter((h) => h.weekday === i + 1).map((h) => `${h.from} – ${h.to}`) }));
}
