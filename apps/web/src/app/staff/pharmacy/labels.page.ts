import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Dispensation } from '@rivecore/contracts';
import { Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { DirectionsPipe } from '../clinical/clinical-text';
import { StockApi } from '../stock-api';

type Item = Dispensation['items'][number];

/** One label for each medicine, for the box (PH-9). On a label printer each label is a page. */
@Component({
  selector: 'rc-labels-page',
  imports: [DayPipe, DirectionsPipe, Icon, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title screen">{{ 'staff.pharmacy.labels' | t }}</h1>
    <div class="rc-row screen"><a class="rc-btn" [routerLink]="['/pharmacy/given', id()]"><rc-icon name="back" />{{ 'staff.back' | t }}</a><button type="button" class="rc-btn rc-btn-primary" (click)="print()">{{ 'staff.frame.print' | t }}</button></div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      <div class="labels">@for (i of d.items; track i.id) {
        <article [attr.aria-label]="i.name">
          @if (d.head.patient) {<p><strong>{{ d.head.patient }}</strong></p>}
          <p><strong>{{ i.name }}</strong>, {{ i.quantity }} {{ i.unit }}</p>
          @if (written(i); as l) {<p class="how">{{ l | directions }}@if (i.instructions) {. {{ i.instructions }}}</p>}
          <p class="small">@if (i.batch) {{{ 'staff.stock.batch' | t }} {{ i.batch }}}@if (i.expiresOn) {, {{ 'staff.pharmacy.useBefore' | t: { day: (i.expiresOn | day) } }}}</p>
          <p class="small">{{ d.head.clinic }}, {{ d.head.branch }}@if (d.head.phone) {, {{ d.head.phone }}}. {{ d.day | day }}. {{ 'staff.pharmacy.children' | t }}</p>
        </article>}</div>
    }
  `,
  styles: `
    :host { display: block; } p { margin: 0; } .labels { display: grid; justify-content: start; gap: var(--rc-space-4); margin-block-start: var(--rc-space-4); }
    article { display: grid; align-content: start; gap: var(--rc-space-1); inline-size: min(88mm, 100%); min-block-size: 45mm; padding: 4mm; border: 1px solid var(--rc-border-strong); border-radius: var(--rc-radius); background: var(--rc-surface-raised); overflow-wrap: anywhere; }
    .how { font-size: var(--rc-text-md); } .small { font-size: var(--rc-text-xs); }
    @media print { .screen { display: none; } .labels { display: block; margin: 0; } article { border: 0; break-after: page; break-inside: avoid; } }
  `,
})
export default class LabelsPage {
  readonly id = input.required<string>();
  private readonly api = inject(StockApi);
  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.dispensation(params) });
  protected print = () => window.print();
  /** The directions of the doctor; a sale without a prescription has none. */
  protected written = ({ dose, route, frequency, durationDays }: Item) => (dose && route && frequency ? { dose, route, frequency, durationDays } : null);
}
