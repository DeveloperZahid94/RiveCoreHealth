import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Avatar, LoadState, Stat } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from './billing-api';
import { BranchStore } from './branch.store';
import { onLiveChange } from './live';
import { MoneyPipe } from './money';

/** The money part of Today: totals for whoever sees the finances, and who comes with an open balance. */
@Component({
  selector: 'rc-billing-today',
  imports: [Avatar, LoadState, MoneyPipe, RouterLink, Stat, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      @let d = data.value();
      <ul class="rc-stats">
        @if (d.money; as m) {
          <li><rc-stat icon="money" tone="success" link="/billing/collections" [value]="m.collectedToday | money" [label]="'staff.today.collected' | t" /></li>
          <li><rc-stat icon="chart" tone="brand" link="/reports/revenue" [value]="m.revenueToday | money" [label]="'staff.today.revenue' | t" /></li>
          <li><rc-stat icon="chart" tone="brand" link="/reports/revenue" [value]="m.revenueMonth | money" [label]="'staff.today.revenueMonth' | t" /></li>
          <li><rc-stat icon="clock" tone="warning" link="/reports/outstanding" [value]="m.outstanding | money" [label]="'staff.today.outstanding' | t" /></li>
        }
        <li><rc-stat icon="file" tone="info" link="/billing" [value]="d.toBill.length + d.drafts" [label]="'staff.today.toBill' | t" /></li>
      </ul>
      @if (d.owing.length) {
        <section class="rc-card rc-stack" aria-labelledby="t-owing"><h2 id="t-owing">{{ 'staff.today.owing' | t }}</h2>
          <ul class="owing">@for (o of d.owing; track o.patient.id) {<li><strong>{{ o.time }}</strong><rc-avatar [name]="o.patient.fullName" /><a [routerLink]="['/patients', o.patient.id, 'billing']">{{ o.patient.fullName }}</a><strong>{{ o.balance | money }}</strong></li>}</ul></section>
      }
    }
  `,
  styles: `
    ul { margin: 0; padding: 0; list-style: none; }
    .rc-stats { grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); }
    .owing li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-2) var(--rc-space-4); } .owing li + li { border-block-start: 1px solid var(--rc-border); }
    .owing a { flex: 1 1 10rem; padding-block: var(--rc-space-3); font-weight: 600; }
  `,
})
export class BillingTodayView {
  private readonly api = inject(BillingApi);
  protected readonly branch = inject(BranchStore);
  protected readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.today(params) });
  constructor() {
    onLiveChange(this.branch.id, ['billing.changed', 'visit.changed', 'appointment.changed'], () => this.data.reload());
  }
}
