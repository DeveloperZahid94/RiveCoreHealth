import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TENANT_STATUSES } from '@rivecore/contracts';
import { EmptyState, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { serverPages, TranslatePipe } from '@rivecore/web-core';
import { STATUS_LABEL, StatusBadge } from './labels';
import { PlatformApi } from './platform-api';

@Component({
  selector: 'rc-clinics-page',
  imports: [DatePipe, EmptyState, Field, Icon, InputDirective, LoadState, Pager, RouterLink, StatusBadge, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head">
      <h1 class="rc-page-title">{{ 'platform.clinics.title' | t }}</h1>
      <div class="rc-row"><a class="rc-btn" routerLink="usage">{{ 'platform.usage.title' | t }}</a>
        @if (api.isSuperAdmin()) {<a class="rc-btn rc-btn-primary" routerLink="new"><rc-icon name="plus" />{{ 'platform.clinics.onboard' | t }}</a>}</div>
    </div>
    <div class="rc-fields filters" role="search">
      <rc-field [label]="'platform.clinics.search' | t"><input rcInput type="search" [value]="q() ?? ''" (input)="search($any($event.target).value)" /></rc-field>
      <rc-field [label]="'platform.clinics.status' | t">
        <select rcInput (change)="filter({ status: $any($event.target).value || null })">
          <option value="">{{ 'platform.clinics.all' | t }}</option>
          @for (s of statuses; track s) {<option [value]="s" [selected]="s === status()">{{ labels[s] | t }}</option>}
        </select>
      </rc-field>
    </div>
    <rc-load-state [of]="page.data" />
    @if (page.data.hasValue()) {
      @if (page.rows().length) {
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.clinics.title' | t">
          <table class="rc-table">
            <thead><tr><th scope="col">{{ 'platform.clinics.name' | t }}</th><th scope="col">{{ 'platform.clinics.kind' | t }}</th><th scope="col">{{ 'platform.clinics.plan' | t }}</th>
              <th scope="col">{{ 'platform.clinics.status' | t }}</th><th scope="col">{{ 'platform.clinics.since' | t }}</th></tr></thead>
            <tbody>
              @for (c of page.rows(); track c.id) {
                <tr><th scope="row"><a [routerLink]="[c.id]">{{ c.name }}</a> @if (c.isDemo) {<span class="rc-badge">{{ 'platform.demo' | t }}</span>}</th><td>{{ c.categories.join(', ') }}</td><td>{{ c.plan }}</td>
                  <td><rc-status-badge [status]="c.status" /></td><td>{{ c.createdAt | date: 'd MMM y' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        <rc-pager [of]="page" />
      } @else {
        <rc-empty-state icon="building" [heading]="'platform.clinics.noneTitle' | t" [text]="'platform.clinics.noneText' | t" />
      }
    }
  `,
  styles: `.filters { max-inline-size: 40rem; margin-block-end: var(--rc-space-4); } rc-pager { margin-block-start: var(--rc-space-4); } td { white-space: nowrap; }`,
})
export default class ClinicsPage {
  /** From the address, so a filtered list can be bookmarked and survives going back. */
  readonly q = input<string>();
  readonly status = input<string>();
  protected readonly api = inject(PlatformApi);
  protected readonly statuses = TENANT_STATUSES;
  protected readonly labels = STATUS_LABEL;
  protected readonly page = serverPages({
    params: () => ({ q: this.q() ?? '', status: this.status() ?? '' }),
    load: (p, at) => this.api.clinics(p.q, p.status, at.cursor ?? undefined),
  });
  private readonly router = inject(Router);
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }
  protected search(q: string): void {
    clearTimeout(this.timer);
    // Somebody who has already clicked a clinic is on the way there: changing the address now would call them back.
    this.timer = setTimeout(() => this.router.currentNavigation() || this.filter({ q: q.trim() || null }), 250);
  }
  protected filter(queryParams: Record<string, string | null>): void {
    void this.router.navigate([], { queryParams, queryParamsHandling: 'merge', replaceUrl: true });
  }
}
