import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LoadState, Pager, TableCards } from '@rivecore/ui';
import { listPages, TranslatePipe } from '@rivecore/web-core';
import { StatusBadge } from './labels';
import { PlatformApi } from './platform-api';

/** How much each clinic uses, against its limits. Numbers only, nothing about patients. */
@Component({
  selector: 'rc-usage-page',
  imports: [DatePipe, LoadState, Pager, RouterLink, StatusBadge, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'platform.usage.title' | t }}</h1>
    <p class="rc-muted">{{ 'platform.usage.text' | t }}</p>
    <rc-load-state [of]="usage" />
    @if (usage.hasValue()) {
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.usage.title' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'platform.clinics.name' | t }}</th><th scope="col">{{ 'platform.clinics.status' | t }}</th><th scope="col">{{ 'platform.field.plan' | t }}</th><th scope="col" class="rc-num">{{ 'platform.clinic.branches' | t }}</th><th scope="col" class="rc-num">{{ 'platform.clinic.staff' | t }}</th><th scope="col" class="rc-num">{{ 'platform.field.maxStorage' | t }}</th>
          <th scope="col" class="rc-num">{{ 'platform.usage.patients' | t }}</th><th scope="col" class="rc-num">{{ 'platform.usage.appointments' | t }}</th><th scope="col" class="rc-num">{{ 'platform.usage.emails' | t }}</th><th scope="col">{{ 'platform.usage.last' | t }}</th></tr></thead>
        <tbody>@for (u of pages.rows(); track u.id) {
          <tr><th scope="row"><a [routerLink]="['/platform/clinics', u.id]">{{ u.name }}</a></th><td><rc-status-badge [status]="u.status" /></td><td>{{ u.plan }}</td>
            @for (x of [[u.branches, u.maxBranches], [u.staff, u.maxStaff], [u.storageMb, u.maxStorageMb]]; track $index) {<td class="rc-num">@if (x[0] >= x[1]) {<span class="rc-badge rc-badge-warning">{{ 'platform.clinic.used' | t: { n: x[0], max: x[1] } }}</span>} @else {{{ 'platform.clinic.used' | t: { n: x[0], max: x[1] } }}}</td>}
            <td class="rc-num">{{ u.patients }}</td><td class="rc-num">{{ u.appointments }}</td><td class="rc-num">{{ u.emails }}</td><td>{{ u.lastUsedAt | date: 'd MMM y' }}</td></tr>
        }</tbody></table></div><rc-pager [of]="pages" />
    }
  `,
})
export default class UsagePage {
  private readonly api = inject(PlatformApi);
  protected readonly usage = resource({ loader: () => this.api.usage() });
  protected readonly pages = listPages(() => (this.usage.hasValue() ? this.usage.value() : []));
}
