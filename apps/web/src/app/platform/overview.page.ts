import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TENANT_STATUSES } from '@rivecore/contracts';
import { Alert, EmptyState, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { STATUS_LABEL } from './labels';
import { PlatformApi } from './platform-api';

@Component({
  selector: 'rc-overview-page',
  imports: [Alert, DatePipe, EmptyState, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'platform.overview.title' | t }}</h1>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      <div class="notes">
        @if (d.failingJobs) {<rc-alert>{{ 'platform.overview.failing' | t: { n: d.failingJobs } }} <a routerLink="/platform/operations">{{ 'platform.ops.title' | t }}</a></rc-alert>}
        @if (d.supportWaiting && api.supports()) {<rc-alert kind="warning">{{ 'platform.overview.support' | t: { n: d.supportWaiting } }} <a routerLink="/platform/support">{{ 'platform.support.title' | t }}</a></rc-alert>}
        @if (d.demos) {<p class="rc-muted">{{ 'platform.overview.demos' | t: { n: d.demos } }}</p>}
      </div>
      @if (tiles().length) {
        <ul class="tiles" [attr.aria-label]="'platform.overview.byStatus' | t">
          @for (tile of tiles(); track tile.status) {
            <li><a class="rc-card" routerLink="/platform/clinics" [queryParams]="{ status: tile.status }"><strong>{{ tile.count }}</strong>{{ tile.label | t }}</a></li>
          }
        </ul>
        @if (d.nextSteps.length) {<section class="rc-card rc-stack next"><h2>{{ 'platform.overview.next' | t }}</h2><ul class="trials">
          @for (c of d.nextSteps; track c.id) {<li><a [routerLink]="['/platform/clinics', c.id]">{{ c.name }}</a>&ngsp;<span class="rc-muted">{{ 'platform.clinic.next' | t: { status: (labels[c.next] | t), date: (c.at | date: 'd MMM y') ?? '' } }}</span></li>}</ul></section>}
        <section class="rc-card rc-stack">
          <h2>{{ 'platform.overview.trials' | t }}</h2>
          <ul class="trials">
            @for (c of data.value().trialsEnding; track c.id) {
              <li><a [routerLink]="['/platform/clinics', c.id]">{{ c.name }}</a>&ngsp;<span class="rc-muted">{{ c.trialEndsAt | date: 'd MMM y' }}</span></li>
            } @empty {<li class="rc-muted">{{ 'platform.overview.noTrials' | t }}</li>}
          </ul>
        </section>
      } @else {
        <rc-empty-state icon="building" [heading]="'platform.overview.emptyTitle' | t" [text]="'platform.overview.emptyText' | t">
          @if (api.isSuperAdmin()) {<a class="rc-btn rc-btn-primary" routerLink="/platform/clinics/new">{{ 'platform.clinics.onboard' | t }}</a>}
        </rc-empty-state>
      }
    }
  `,
  styles: `
    .notes { display: grid; gap: var(--rc-space-3); margin-block-end: var(--rc-space-4); } .notes p { margin: 0; } .next { margin-block-end: var(--rc-space-4); }
    ul { margin: 0; padding: 0; list-style: none; }
    .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); gap: var(--rc-space-4); margin-block-end: var(--rc-space-6); }
    .tiles a { display: grid; color: var(--rc-text); text-decoration: none; }
    .tiles a:hover { border-color: var(--rc-brand); }
    .tiles strong { font-size: var(--rc-text-2xl); line-height: 1.2; }
    .trials li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; min-block-size: var(--rc-target); }
  `,
})
export default class OverviewPage {
  protected readonly api = inject(PlatformApi);
  protected readonly labels = STATUS_LABEL;
  protected readonly data = resource({ loader: () => this.api.overview() });
  protected readonly tiles = computed(() => {
    const counts = this.data.hasValue() ? this.data.value().byStatus : {};
    return TENANT_STATUSES.filter((s) => counts[s]).map((status) => ({ status, count: counts[status], label: STATUS_LABEL[status] }));
  });
}
