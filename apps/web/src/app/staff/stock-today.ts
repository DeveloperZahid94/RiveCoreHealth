import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { LoadState, Stat } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { BranchStore } from './branch.store';
import { ClinicStore } from './clinic.store';
import { onLiveChange } from './live';
import { StockApi } from './stock-api';

/** The stock and pharmacy part of Today. */
@Component({
  selector: 'rc-stock-today',
  imports: [LoadState, Stat, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      @let d = data.value();
      <ul class="rc-stats">
        @if (d.toDispense !== null && store.dispenses()) {<li><rc-stat icon="pill" tone="brand" link="/pharmacy" [value]="d.toDispense" [label]="'staff.today.toDispense' | t" /></li>}
        <li><rc-stat icon="box" [tone]="d.low ? 'warning' : 'plain'" link="/inventory/stock" [query]="{ view: 'low' }" [value]="d.low" [label]="'staff.today.low' | t" /></li>
        <li><rc-stat icon="clock" [tone]="d.expiring ? 'warning' : 'plain'" link="/inventory/stock" [query]="{ view: 'expiring' }" [value]="d.expiring" [label]="'staff.today.expiring' | t" /></li>
        @if (d.expired) {<li><rc-stat icon="alert" tone="danger" link="/inventory/stock" [query]="{ view: 'expired' }" [value]="d.expired" [label]="'staff.today.expired' | t" /></li>}
        @if (d.incoming) {<li><rc-stat icon="layers" tone="info" link="/inventory/documents" [value]="d.incoming" [label]="'staff.today.incoming' | t" /></li>}
      </ul>
    }
  `,
  styles: `.rc-stats { grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); }`,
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
