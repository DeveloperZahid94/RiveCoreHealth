import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { BranchPicker } from './branch-picker';
import { BranchStore } from './branch.store';
import { ClinicStore } from './clinic.store';
import { onLiveChange } from './live';
import { StockApi } from './stock-api';

/** The stock and pharmacy part of Today. */
@Component({
  selector: 'rc-stock-today',
  imports: [BranchPicker, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (!store.schedules() && !store.bills()) {<rc-branch-picker />}
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      @let d = data.value();
      <ul>
        @if (d.toDispense !== null && store.dispenses()) {<li><a class="rc-card" routerLink="/pharmacy"><strong>{{ d.toDispense }}</strong>{{ 'staff.today.toDispense' | t }}</a></li>}
        <li><a class="rc-card" routerLink="/inventory/stock" [queryParams]="{ view: 'low' }"><strong>{{ d.low }}</strong>{{ 'staff.today.low' | t }}</a></li>
        <li><a class="rc-card" routerLink="/inventory/stock" [queryParams]="{ view: 'expiring' }"><strong>{{ d.expiring }}</strong>{{ 'staff.today.expiring' | t }}</a></li>
        @if (d.expired) {<li><a class="rc-card" routerLink="/inventory/stock" [queryParams]="{ view: 'expired' }"><strong>{{ d.expired }}</strong>{{ 'staff.today.expired' | t }}</a></li>}
        @if (d.incoming) {<li><a class="rc-card" routerLink="/inventory/documents"><strong>{{ d.incoming }}</strong>{{ 'staff.today.incoming' | t }}</a></li>}
      </ul>
    }
  `,
  styles: `
    ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: var(--rc-space-3); margin: 0; padding: 0; list-style: none; }
    a { display: grid; block-size: 100%; padding: var(--rc-space-4); color: var(--rc-text-muted); text-decoration: none; } a:hover { border-color: var(--rc-brand); }
    strong { color: var(--rc-text); font-size: var(--rc-text-xl); }
  `,
})
export class StockTodayView {
  private readonly api = inject(StockApi);
  protected readonly branch = inject(BranchStore);
  protected readonly store = inject(ClinicStore);
  protected readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.alerts(params) });
  constructor() {
    onLiveChange(this.branch.id, ['stock.changed', 'prescription.issued', 'prescription.dispensed'], () => this.data.reload());
  }
}
