import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { SUPPORT_TICKET_STATUSES, type SupportTicketStatus } from '@rivecore/contracts';
import { EmptyState, Field, InputDirective, LoadState, Pager, Stat, TableCards } from '@rivecore/ui';
import { serverPages, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi } from './platform-api';
import { CATEGORY, STATUS } from './ticket-text';

/** Requests of all clinics (docs 6.7): first what waits for us, urgent ones on top. */
@Component({
  selector: 'rc-platform-tickets-page',
  imports: [DatePipe, EmptyState, Field, InputDirective, LoadState, Pager, RouterLink, Stat, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'platform.tickets.title' | t }}</h1></div>
    <rc-load-state [of]="list.data" />
    @if (list.data.value(); as d) {
      <ul class="rc-stats">
        <li><rc-stat icon="mail" [tone]="d.counts.open ? 'danger' : 'success'" link="/platform/tickets" [query]="{ status: 'open' }" [value]="d.counts.open" [label]="'platform.tickets.open' | t" /></li>
        <li><rc-stat icon="settings" tone="info" link="/platform/tickets" [query]="{ status: 'working' }" [value]="d.counts.working" [label]="'platform.tickets.working' | t" /></li>
        <li><rc-stat icon="clock" tone="warning" link="/platform/tickets" [query]="{ status: 'waiting' }" [value]="d.counts.waiting" [label]="'platform.tickets.waiting' | t" /></li>
      </ul>
      <div class="rc-fields filters" role="search">
        <rc-field [label]="'platform.tickets.find' | t"><input rcInput #words type="search" [value]="q() ?? ''" autocomplete="off" (input)="search(words.value)" /></rc-field>
        <rc-field [label]="'platform.clinics.status' | t"><select rcInput #pick (change)="filter({ status: pick.value })"><option value="unsolved" [selected]="chosen() === 'unsolved'">{{ 'platform.tickets.unsolved' | t }}</option>@for (s of statuses; track s) {<option [value]="s" [selected]="chosen() === s">{{ look[s].label | t }}</option>}<option value="all" [selected]="chosen() === 'all'">{{ 'platform.tickets.all' | t }}</option></select></rc-field>
        <label class="rc-check"><input type="checkbox" #own [checked]="!!mine()" (change)="filter({ mine: own.checked ? 'true' : null })" />{{ 'platform.tickets.mine' | t }}</label>
      </div>
      @if (list.rows().length) {
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.tickets.title' | t"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'platform.tickets.subject' | t }}</th><th scope="col">{{ 'platform.audit.clinic' | t }}</th><th scope="col">{{ 'platform.clinics.status' | t }}</th><th scope="col">{{ 'platform.tickets.assignee' | t }}</th><th scope="col">{{ 'platform.tickets.last' | t }}</th></tr></thead>
          <tbody>@for (x of list.rows(); track x.id) {<tr><th scope="row"><a [routerLink]="['/platform/tickets', x.id]">{{ x.subject }}</a><br /><span class="rc-muted">T-{{ x.number }} · {{ category[x.category] | t }}</span>@if (x.urgent) {&ngsp;<span class="rc-badge rc-badge-danger">{{ 'platform.tickets.urgent' | t }}</span>}</th>
            <td>{{ x.clinic }}</td><td><span class="rc-badge" [class]="look[x.status].badge">{{ look[x.status].label | t }}</span></td><td>{{ x.assignee ?? ('platform.tickets.nobody' | t) }}</td><td>{{ x.lastAt | date: 'd MMM y, HH:mm' }}</td></tr>}</tbody></table></div><rc-pager [of]="list" />
      } @else {<rc-empty-state icon="check" [heading]="'platform.tickets.none' | t" [text]="'platform.tickets.noneText' | t" />}
    }
  `,
  styles: `.rc-stats, .filters { margin-block-end: var(--rc-space-4); } .filters .rc-check { align-self: end; }`,
})
export default class PlatformTicketsPage {
  /** From the address, so a filtered list survives going back. */
  readonly q = input<string>();
  readonly status = input<string>();
  readonly mine = input<string>();
  private readonly api = inject(PlatformApi);
  private readonly router = inject(Router);
  protected readonly statuses = SUPPORT_TICKET_STATUSES;
  protected readonly category = CATEGORY;
  protected readonly look = STATUS;
  protected readonly chosen = computed(() => (this.status() ?? 'unsolved') as SupportTicketStatus | 'unsolved' | 'all');
  protected readonly list = serverPages({ params: () => ({ q: this.q(), status: this.chosen() === 'all' ? undefined : this.chosen(), mine: this.mine() }), load: (p, at) => this.api.tickets({ ...p, offset: String(at.offset) }) });
  private timer?: ReturnType<typeof setTimeout>;
  protected search(q: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.router.currentNavigation() || this.filter({ q: q.trim() || null }), 250);
  }
  protected filter(queryParams: Record<string, string | null>): void {
    void this.router.navigate([], { queryParams, queryParamsHandling: 'merge', replaceUrl: true });
  }
}
