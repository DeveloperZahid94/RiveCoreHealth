import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from './billing-api';
import { BranchPicker } from './branch-picker';
import { BranchStore } from './branch.store';
import { ClinicStore } from './clinic.store';
import { onLiveChange } from './live';
import { MoneyPipe } from './money';

/** The money part of Today: totals for whoever sees the finances, and who comes with an open balance. */
@Component({
  selector: 'rc-billing-today',
  imports: [BranchPicker, LoadState, MoneyPipe, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (!store.schedules()) {<rc-branch-picker />}
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      @let d = data.value();
      <ul class="figures">
        @if (d.money; as m) {
          <li><a class="rc-card" routerLink="/billing/collections"><strong>{{ m.collectedToday | money }}</strong>{{ 'staff.today.collected' | t }}</a></li>
          <li><a class="rc-card" routerLink="/reports/revenue"><strong>{{ m.revenueToday | money }}</strong>{{ 'staff.today.revenue' | t }}</a></li>
          <li><a class="rc-card" routerLink="/reports/revenue"><strong>{{ m.revenueMonth | money }}</strong>{{ 'staff.today.revenueMonth' | t }}</a></li>
          <li><a class="rc-card" routerLink="/reports/outstanding"><strong>{{ m.outstanding | money }}</strong>{{ 'staff.today.outstanding' | t }}</a></li>
        }
        <li><a class="rc-card" routerLink="/billing"><strong>{{ d.toBill.length + d.drafts }}</strong>{{ 'staff.today.toBill' | t }}</a></li>
      </ul>
      @if (d.owing.length) {
        <section class="rc-card rc-stack" aria-labelledby="t-owing"><h2 id="t-owing">{{ 'staff.today.owing' | t }}</h2>
          <ul class="owing">@for (o of d.owing; track o.patient.id) {<li><span>{{ o.time }}</span><a [routerLink]="['/patients', o.patient.id, 'billing']">{{ o.patient.fullName }}</a><strong>{{ o.balance | money }}</strong></li>}</ul></section>
      }
    }
  `,
  styles: `
    ul { margin: 0; padding: 0; list-style: none; }
    .figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: var(--rc-space-3); }
    .figures a { display: grid; block-size: 100%; padding: var(--rc-space-4); color: var(--rc-text-muted); text-decoration: none; } .figures a:hover { border-color: var(--rc-brand); }
    .figures strong { color: var(--rc-text); font-size: var(--rc-text-xl); overflow-wrap: anywhere; }
    .owing li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-2) var(--rc-space-4); } .owing li + li { border-block-start: 1px solid var(--rc-border); }
    .owing a { flex: 1 1 10rem; padding-block: var(--rc-space-3); font-weight: 600; }
  `,
})
export class BillingTodayView {
  private readonly api = inject(BillingApi);
  protected readonly branch = inject(BranchStore);
  protected readonly store = inject(ClinicStore);
  protected readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.today(params) });
  constructor() {
    onLiveChange(this.branch.id, ['billing.changed', 'visit.changed', 'appointment.changed'], () => this.data.reload());
  }
}
