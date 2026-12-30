import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TENANT_STATUSES } from '@rivecore/contracts';
import { Alert, EmptyState, LoadState, Stat } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { STATUS_LABEL } from './labels';
import { PlatformApi } from './platform-api';

const LOOK = {
  trial: { icon: 'clock', tone: 'info' }, active: { icon: 'check', tone: 'success' }, past_due: { icon: 'money', tone: 'warning' },
  read_only: { icon: 'lock', tone: 'warning' }, suspended: { icon: 'alert', tone: 'danger' }, closed: { icon: 'close', tone: 'plain' },
} as const;

@Component({
  selector: 'rc-overview-page',
  imports: [Alert, DatePipe, EmptyState, LoadState, RouterLink, Stat, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'platform.overview.title' | t }}</h1>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      <div class="notes">
        @if (d.failingJobs) {<rc-alert>{{ 'platform.overview.failing' | t: { n: d.failingJobs } }} <a routerLink="/platform/operations">{{ 'platform.ops.title' | t }}</a></rc-alert>}
        @if (d.ticketsOpen) {<rc-alert kind="warning">{{ 'platform.overview.tickets' | t: { n: d.ticketsOpen } }} <a routerLink="/platform/tickets">{{ 'platform.tickets.title' | t }}</a></rc-alert>}
        @if (d.supportWaiting && api.supports()) {<rc-alert kind="warning">{{ 'platform.overview.support' | t: { n: d.supportWaiting } }} <a routerLink="/platform/support">{{ 'platform.support.title' | t }}</a></rc-alert>}
        @if (d.demos) {<p class="rc-muted">{{ 'platform.overview.demos' | t: { n: d.demos } }}</p>}
      </div>
      @if (tiles().length) {
        <ul class="rc-stats" [attr.aria-label]="'platform.overview.byStatus' | t">
          @for (tile of tiles(); track tile.status) {
            <li><rc-stat [icon]="tile.icon" [tone]="tile.tone" link="/platform/clinics" [query]="{ status: tile.status }" [value]="tile.count" [label]="tile.label | t" /></li>
          }
        </ul>
        <div class="rc-split">
        @if (d.nextSteps.length) {<section class="rc-card rc-stack"><h2>{{ 'platform.overview.next' | t }}</h2><ul class="trials">
          @for (c of d.nextSteps; track c.id) {<li><a [routerLink]="['/platform/clinics', c.id]">{{ c.name }}</a>&ngsp;<span class="rc-muted">{{ 'platform.clinic.next' | t: { status: (labels[c.next] | t), date: (c.at | date: 'd MMM y') ?? '' } }}</span></li>}</ul></section>}
        <section class="rc-card rc-stack">
          <h2>{{ 'platform.overview.trials' | t }}</h2>
          <ul class="trials">
            @for (c of data.value().trialsEnding; track c.id) {
              <li><a [routerLink]="['/platform/clinics', c.id]">{{ c.name }}</a>&ngsp;<span class="rc-muted">{{ c.trialEndsAt | date: 'd MMM y' }}</span></li>
            } @empty {<li class="rc-muted">{{ 'platform.overview.noTrials' | t }}</li>}
          </ul>
        </section>
        </div>
      } @else {
        <rc-empty-state icon="building" [heading]="'platform.overview.emptyTitle' | t" [text]="'platform.overview.emptyText' | t">
          @if (api.isSuperAdmin()) {<a class="rc-btn rc-btn-primary" routerLink="/platform/clinics/new">{{ 'platform.clinics.onboard' | t }}</a>}
        </rc-empty-state>
      }
    }
  `,
  styles: `
    .notes { display: grid; gap: var(--rc-space-3); margin-block-end: var(--rc-space-4); } .notes p { margin: 0; }
    .trials { margin: 0; padding: 0; list-style: none; }
    .rc-stats { grid-template-columns: repeat(auto-fill, minmax(min(100%, 11rem), 1fr)); margin-block-end: var(--rc-space-6); }
    .trials li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; min-block-size: var(--rc-target); } .trials li + li { border-block-start: 1px solid var(--rc-border); } .trials a { font-weight: 600; }
  `,
})
export default class OverviewPage {
  protected readonly api = inject(PlatformApi);
  protected readonly labels = STATUS_LABEL;
  protected readonly data = resource({ loader: () => this.api.overview() });
  protected readonly tiles = computed(() => {
    const counts = this.data.hasValue() ? this.data.value().byStatus : {};
    return TENANT_STATUSES.filter((s) => counts[s]).map((status) => ({ status, count: counts[status] ?? 0, label: STATUS_LABEL[status], ...LOOK[status] }));
  });
}
