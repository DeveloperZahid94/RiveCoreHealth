import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { Pay } from '@rivecore/contracts';
import { TranslatePipe } from '@rivecore/web-core';
import { MoneyPipe } from '../money';
import { PAY_LINE } from './team-text';

/** How a salary was worked out, line by line, so that anybody can check it (PY-2). */
@Component({
  selector: 'rc-pay-lines',
  imports: [MoneyPipe, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = pay();
    <table><thead class="rc-spoken"><tr><th scope="col">{{ 'staff.pay.what' | t }}</th><th scope="col">{{ 'staff.pay.amount' | t }}</th></tr></thead>
      <tbody>@for (l of p.lines; track $index) {<tr><th scope="row">{{ labels[l.kind] | t: { n: l.quantity ?? '' } }}@if (l.name) {: {{ l.name }}}
          @if (l.id && removable()) {<button type="button" class="rc-btn rc-btn-ghost" [attr.aria-label]="('staff.pay.remove' | t) + ': ' + (labels[l.kind] | t: { n: '' })" (click)="removed.emit(l.id)">{{ 'staff.pay.remove' | t }}</button>}</th><td>{{ l.amount | money }}</td></tr>}</tbody>
      <tfoot>@if (p.gross !== p.net) {<tr><th scope="row">{{ 'staff.pay.gross' | t }}</th><td>{{ p.gross | money }}</td></tr>}<tr class="net"><th scope="row">{{ 'staff.pay.net' | t }}</th><td>{{ p.net | money }}</td></tr>
        @if (short()) {<tr><th scope="row">{{ 'staff.pay.short' | t }}</th><td>{{ p.short | money }}</td></tr>}</tfoot></table>
    <p class="rc-muted">{{ 'staff.pay.basis' | t: { worked: p.days.worked + p.days.extra, due: p.days.due, hours: p.days.hours } }}</p>
  `,
  styles: `
    :host { display: grid; gap: var(--rc-space-3); } table { inline-size: 100%; border-collapse: collapse; } th { font-weight: 400; text-align: start; } td { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; } tbody th, tbody td, tfoot th, tfoot td { padding: var(--rc-space-2) 0; border-block-end: 1px solid var(--rc-border); }
    .net > * { font-size: var(--rc-text-lg); font-weight: 700; }
  `,
})
export class PayLines {
  readonly pay = input.required<Pay>();
  readonly removable = input(false);
  readonly removed = output<string>();
  protected readonly labels = PAY_LINE;
  protected readonly short = computed(() => Number(this.pay().short) > 0);
}
