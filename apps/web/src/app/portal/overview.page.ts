import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EmptyState, Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { PortalApi } from './portal-api';
import { DayPipe, dayText, MoneyPipe, visitLabel } from './portal-text';
import { PortalStore } from './portal.store';
import { VisitTools } from './visit-tools';

/** What a patient sees first after signing in: the next visit, what waits for them, and the ways on. Nothing here needs a new code. */
@Component({
  selector: 'rc-portal-overview-page',
  imports: [DayPipe, EmptyState, Icon, LoadState, MoneyPipe, RouterLink, TranslatePipe, VisitTools],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ name() ? ('portal.overview.hello' | t: { name: name() }) : ('portal.nav.overview' | t) }}</h1>
    <rc-load-state [of]="visits" />
    @if (visits.hasValue()) {
      @if (next(); as v) {
        @let label = labelOf(v);
        <section class="next" aria-labelledby="next-visit">
          <p class="date" aria-hidden="true"><span>{{ part(v.day, 'week') }}</span><strong>{{ +v.day.slice(8) }}</strong><span>{{ part(v.day, 'month') }}</span></p>
          <div class="rc-stack"><h2 id="next-visit">{{ 'portal.overview.next' | t }}</h2>
            <p class="when">{{ v.day | day }}, {{ v.from }}</p>
            <p>{{ v.service }}, {{ v.practitioner }}<br />{{ v.patient }}<br />{{ v.branch }}</p>
            <p><span class="rc-badge" [class]="label.badge"><rc-icon [name]="label.icon" />{{ label.label | t }}</span></p>
            <rc-visit-tools [visit]="v" />
            <p><a [routerLink]="store.base() + '/visits'">{{ (more() ? 'portal.overview.allVisits' : 'portal.overview.change') | t: { n: more() + 1 } }}</a></p></div>
        </section>
      } @else {
        <rc-empty-state icon="calendar" [heading]="'portal.visits.none' | t" [text]="'portal.visits.noneText' | t" />
        @if (store.clinic()?.booking) {<p class="book"><a class="rc-btn rc-btn-primary" [routerLink]="store.base() + '/book'"><rc-icon name="plus" />{{ 'portal.book' | t }}</a></p>}
      }
    }
    @if (money.hasValue()) {
      @for (m of money.value(); track m.id) {
        @if (m.due) {<a class="tile wait" [routerLink]="store.base() + '/records'"><rc-icon name="money" /><span><strong>{{ 'portal.bill.balance' | t }}: {{ m.balance | money }}</strong><br />{{ m.name }}</span></a>}
        @if (m.plans) {<a class="tile wait" [routerLink]="store.base() + '/records'"><rc-icon name="list" /><span><strong>{{ 'portal.overview.plan' | t }}</strong><br />{{ m.name }}</span></a>}
      }
    }
    <nav class="tiles" [attr.aria-label]="'portal.overview.ways' | t">
      @if (next() && store.clinic()?.booking) {<a class="tile" [routerLink]="store.base() + '/book'"><rc-icon name="plus" /><strong>{{ 'portal.book' | t }}</strong></a>}
      <a class="tile" [routerLink]="store.base() + '/records'"><rc-icon name="file" /><span><strong>{{ 'portal.nav.records' | t }}</strong><br />{{ 'portal.overview.recordsText' | t }}</span></a>
      <a class="tile" [routerLink]="store.base() + '/me'"><rc-icon name="user" /><span><strong>{{ 'portal.nav.me' | t }}</strong><br />{{ 'portal.overview.meText' | t }}</span></a>
      @if (store.clinic()?.phone; as phone) {<a class="tile" [href]="'tel:' + phone"><rc-icon name="phone" /><strong>{{ 'portal.call' | t: { phone } }}</strong></a>}
    </nav>
  `,
  styles: `
    h1 { font-size: var(--rc-text-2xl); font-weight: 500; overflow-wrap: anywhere; } .next { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--rc-space-6); padding: var(--rc-space-6); border-radius: var(--rc-radius-card); background: var(--rc-brand-soft); } .next h2 { font-size: var(--rc-text-sm); } .when { font-size: var(--rc-text-lg); font-weight: 600; } .next p { margin: 0; } .next a { color: var(--rc-brand-strong); }
    .date { display: grid; align-content: center; justify-items: center; align-self: start; inline-size: 6rem; padding-block: var(--rc-space-4); border-radius: var(--rc-radius-card); background: var(--rc-brand); color: var(--rc-text-on-brand); } .date strong { font-size: 2.6rem; line-height: 1.1; }
    .book { text-align: center; } .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: var(--rc-space-4); margin-block-start: var(--rc-space-6); }
    .tile { display: flex; align-items: center; gap: var(--rc-space-4); min-block-size: 76px; padding: var(--rc-space-4); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); color: var(--rc-text); text-decoration: none; } .tile:hover { border-color: var(--rc-brand); } .tile rc-icon { flex: none; color: var(--rc-brand-strong); font-size: 1.5rem; } .wait { margin-block-start: var(--rc-space-4); border-color: var(--rc-brand); }
    @media (max-width: 480px) { .next { grid-template-columns: minmax(0, 1fr); padding: var(--rc-space-4); } .date { display: none; } }
  `,
})
export default class OverviewPage {
  protected readonly store = inject(PortalStore);
  private readonly api = inject(PortalApi);
  protected readonly labelOf = visitLabel;
  protected part = (day: string, of: 'week' | 'month') => (of === 'week' ? dayText(day, 'week') : dayText(day, 'month').split(' ')[0]);
  protected readonly visits = resource({ loader: () => this.api.visits() });
  private readonly me = resource({ loader: () => this.api.me() });
  /** The holder's own first name; an account can also be for others only. */
  protected readonly name = computed(() => (this.me.hasValue() ? (this.me.value().fullName ?? '').split(' ')[0] : ''));
  private readonly coming = computed(() => (this.visits.hasValue() ? this.visits.value().filter((v) => v.upcoming).sort((a, b) => a.startsAt.localeCompare(b.startsAt)) : []));
  protected readonly next = computed(() => this.coming()[0]);
  protected readonly more = computed(() => this.coming().length - 1);
  protected readonly money = resource({
    params: () => (this.me.hasValue() ? this.me.value().people.filter((p) => p.verified && !p.closed) : undefined),
    loader: ({ params }) => Promise.all(params.map(async (p) => {
      const { balance, plans } = await this.api.bills(p.patientId);
      return { id: p.patientId, name: p.fullName, balance, due: /[1-9]/.test(balance) && !balance.startsWith('-'), plans: plans.some((x) => x.status === 'presented') };
    })),
  });
}
