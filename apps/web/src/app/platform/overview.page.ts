import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TENANT_STATUSES } from '@rivecore/contracts';
import { EmptyState, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { STATUS_LABEL } from './labels';
import { PlatformApi } from './platform-api';

@Component({
  selector: 'rc-overview-page',
  imports: [DatePipe, EmptyState, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'platform.overview.title' | t }}</h1>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @if (tiles().length) {
        <ul class="tiles" [attr.aria-label]="'platform.overview.byStatus' | t">
          @for (tile of tiles(); track tile.status) {
            <li><a class="rc-card" routerLink="/platform/clinics" [queryParams]="{ status: tile.status }"><strong>{{ tile.count }}</strong>{{ tile.label | t }}</a></li>
          }
        </ul>
        <section class="rc-card rc-stack">
          <h2>{{ 'platform.overview.trials' | t }}</h2>
          <ul class="trials">
            @for (c of data.value().trialsEnding; track c.id) {
              <li><a [routerLink]="['/platform/clinics', c.id]">{{ c.name }}</a> <span class="rc-muted">{{ c.trialEndsAt | date: 'd MMM y' }}</span></li>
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
  protected readonly data = resource({ loader: () => this.api.overview() });
  protected readonly tiles = computed(() => {
    const counts = this.data.hasValue() ? this.data.value().byStatus : {};
    return TENANT_STATUSES.filter((s) => counts[s]).map((status) => ({ status, count: counts[status], label: STATUS_LABEL[status] }));
  });
}
