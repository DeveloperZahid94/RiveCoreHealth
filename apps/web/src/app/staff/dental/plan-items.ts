import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { TreatmentPlan } from '@rivecore/contracts';
import { Icon, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { MoneyPipe } from '../money';

/** The treatments of a plan with prices, phase by phase. On the screen and on paper. */
@Component({
  selector: 'rc-plan-items',
  imports: [DayPipe, Icon, MoneyPipe, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = plan();
    <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="p.name"><table class="rc-table">
      <thead><tr><th scope="col">{{ 'staff.plan.treatment' | t }}</th><th scope="col">{{ 'staff.plan.tooth' | t }}</th><th scope="col" class="rc-num">{{ 'staff.plan.price' | t }}</th>@if (progress()) {<th scope="col">{{ 'staff.plan.done' | t }}</th>}</tr></thead>
      @for (g of phases(); track g.phase) {
        <tbody>
          @if (phases().length > 1) {<tr class="phase"><th scope="colgroup" [attr.colspan]="progress() ? 4 : 3">{{ 'staff.plan.phaseN' | t: { n: g.phase } }}</th></tr>}
          @for (i of g.items; track i.id) {
            <tr><th scope="row">{{ i.name }}@if (i.quantity > 1) { × {{ i.quantity }}}@if (i.note) {<br /><span class="note">{{ i.note }}</span>}</th><td>{{ i.toothText }}</td>
              <td class="rc-num">@if (i.price !== null) {{{ i.amount | money }}} @else {<span class="rc-badge rc-badge-warning">{{ 'staff.plan.noPrice' | t }}</span>}</td>
              @if (progress()) {<td class="rc-date">@if (i.doneOn) {<span class="rc-badge rc-badge-success"><rc-icon name="check" />{{ i.doneOn | day }}</span>}</td>}</tr>
          }
        </tbody>
      }
    </table></div>
    <dl>@if (p.tax !== '0.00') {<div><dt>{{ 'staff.plan.net' | t }}</dt><dd>{{ p.net | money }}</dd></div><div><dt>{{ 'staff.plan.tax' | t }}</dt><dd>{{ p.tax | money }}</dd></div>}<div class="total"><dt>{{ 'staff.plan.total' | t }}</dt><dd>{{ p.total | money }}</dd></div></dl>
  `,
  styles: `
    :host { display: block; } .phase th { background: var(--rc-surface); color: var(--rc-text-muted); } .note { color: var(--rc-text-muted); font-weight: 400; }
    dl { display: grid; justify-content: end; gap: var(--rc-space-1); margin: var(--rc-space-3) 0 0; } dl > div { display: flex; justify-content: space-between; gap: var(--rc-space-6); } dd { margin: 0; font-variant-numeric: tabular-nums; } .total { font-weight: 700; }
  `,
})
export class PlanItems {
  readonly plan = input.required<TreatmentPlan>();
  /** With the days on which something was done. */
  readonly progress = input(false);
  protected readonly phases = computed(() => { const items = this.plan().items; return [...new Set(items.map((i) => i.phase))].map((phase) => ({ phase, items: items.filter((i) => i.phase === phase) })); });
}
