import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EmptyState, Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { CancelVisit } from './cancel-visit';
import { PastVisits } from './past-visits';
import { PortalApi } from './portal-api';
import { DayPipe, dayText, otherZone, visitLabel } from './portal-text';
import { PortalStore } from './portal.store';
import { VisitTools } from './visit-tools';

/** All visits of the account's people (PP-5). */
@Component({
  selector: 'rc-portal-visits-page',
  imports: [CancelVisit, DayPipe, EmptyState, Icon, LoadState, PastVisits, RouterLink, TranslatePipe, VisitTools],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'portal.nav.visits' | t }}</h1>
      @if (store.clinic()?.booking) {<a class="rc-btn rc-btn-primary" [routerLink]="store.base() + '/book'"><rc-icon name="plus" />{{ 'portal.book' | t }}</a>}</div>
    <rc-load-state [of]="visits" />
    @if (visits.hasValue()) {
      <section class="rc-stack" [attr.aria-label]="'portal.visits.next' | t">
        @for (v of coming(); track v.id) {
          @let label = labelOf(v); @let zone = zoneOf(v.timezone);
          <article class="rc-card coming">
            <p class="date" aria-hidden="true"><span>{{ week(v.day) }}</span><strong>{{ +v.day.slice(8) }}</strong><span>{{ month(v.day) }}</span></p>
            <div class="rc-stack">
              <div class="top"><h2>{{ v.day | day }}, {{ v.from }}</h2><span class="rc-badge" [class]="label.badge"><rc-icon [name]="label.icon" />{{ label.label | t }}</span></div>
              <p><strong>{{ v.patient }}</strong><br />{{ v.service }}, {{ v.practitioner }}<br />{{ v.branch }}@if (v.address) {<br /><span class="lines">{{ v.address }}</span>}</p>
              @if (zone) {<p class="rc-muted">{{ 'portal.when.zone' | t: { zone } }}</p>}
              <rc-visit-tools [visit]="v" />
              @if (v.canMove || v.canCancel) {
                <div class="rc-row change">
                  @if (v.canMove) {<a class="rc-btn" [routerLink]="store.base() + '/visits/' + v.id + '/move'">{{ 'portal.visits.move' | t }}</a>}
                  @if (v.canCancel) {<button type="button" class="rc-btn rc-btn-danger" (click)="leaving.ask(v)">{{ 'portal.visits.cancel' | t }}</button>}
                </div>
              } @else {<p class="rc-muted">{{ 'portal.visits.late' | t: { n: store.clinic()?.cancelHours ?? 0 } }}</p>}
            </div>
          </article>
        } @empty {<rc-empty-state icon="calendar" [heading]="'portal.visits.none' | t" [text]="'portal.visits.noneText' | t" />}
      </section>
      @if (past().length) {
        <section class="rc-card before" aria-labelledby="past"><h2 id="past">{{ 'portal.visits.past' | t }}</h2><p class="rc-muted">{{ 'portal.visits.pastText' | t }}</p>
          @for (y of past(); track y.year) {<h3>{{ y.year }}</h3><rc-past-visits [visits]="y.visits" />}</section>
      }
    }
    <rc-cancel-visit #leaving (done)="visits.reload()" />
  `,
  styles: `
    .rc-page-title { font-size: clamp(1.75rem, 1.3rem + 1.6vw, 2.5rem); font-weight: 300; letter-spacing: -0.02em; }
    .top { display: flex; flex-wrap: wrap; align-items: start; justify-content: space-between; gap: var(--rc-space-2); } .lines { white-space: pre-line; } .before { margin-block-start: var(--rc-space-6); } h3 { margin-block: var(--rc-space-6) var(--rc-space-2); color: var(--rc-text-muted); font-size: var(--rc-text-sm); }
    .coming { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: var(--rc-space-6); box-shadow: var(--rc-shadow-1); } .date { display: grid; justify-items: center; inline-size: 6rem; padding-block: var(--rc-space-4); border-radius: var(--rc-radius-card); background: var(--rc-brand-soft); color: var(--rc-brand-strong); } .date strong { font-size: 2.6rem; font-weight: 300; line-height: 1.1; }
    .change { padding-block-start: var(--rc-space-4); border-block-start: 1px solid var(--rc-border); }
    @media (max-width: 600px) { .rc-card { padding: var(--rc-space-4); } .coming { grid-template-columns: minmax(0, 1fr); } .date { display: none; } }
  `,
})
export default class VisitsPage {
  protected readonly store = inject(PortalStore);
  private readonly api = inject(PortalApi);
  protected readonly visits = resource({ loader: () => this.api.visits() });
  private readonly all = computed(() => (this.visits.hasValue() ? this.visits.value() : []));
  protected readonly coming = computed(() => this.all().filter((v) => v.upcoming).sort((a, b) => a.startsAt.localeCompare(b.startsAt)));
  protected readonly past = computed(() => {
    const visits = this.all().filter((v) => !v.upcoming).sort((a, b) => b.startsAt.localeCompare(a.startsAt));
    return [...new Set(visits.map((v) => v.day.slice(0, 4)))].map((year) => ({ year, visits: visits.filter((v) => v.day.startsWith(year)) }));
  });
  protected readonly labelOf = visitLabel;
  protected readonly zoneOf = otherZone;
  protected week = (day: string) => dayText(day, 'week');
  protected month = (day: string) => dayText(day, 'month').split(' ')[0];
}
