import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import type { Batch } from '@rivecore/contracts';
import { Field, InputDirective } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';

/** Which batch. The one that expires first is offered; another can be chosen (PH-4). */
@Component({
  selector: 'rc-batch-field',
  imports: [DayPipe, Field, InputDirective, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-field [label]="'staff.stock.batch' | t"><select #s rcInput (change)="batchId.set(s.value)">
      @if (automatic()) {<option value="" [selected]="!batchId()">{{ 'staff.stock.firstExpiry' | t }}@if (usable()[0]; as b) {: {{ b.number }}@if (b.expiresOn) {, {{ b.expiresOn | day }}}}</option>}
      @for (b of automatic() ? usable() : batches(); track b.id) {<option [value]="b.id" [selected]="b.id === batchId()">{{ b.number || ('staff.stock.noNumber' | t) }}@if (b.expiresOn) {, {{ b.expiresOn | day }}}@if (b.state === 'expired') { ({{ 'staff.stock.expired' | t }})}, {{ 'staff.stock.left' | t: { n: b.quantity } }}</option>}</select></rc-field>
  `,
})
export class BatchField {
  readonly batches = input.required<Batch[]>();
  /** Leave the choice to the system. Without it a batch must be chosen, and expired ones are there too. */
  readonly automatic = input(false);
  readonly batchId = model.required<string>();
  protected readonly usable = computed(() => this.batches().filter((b) => b.state !== 'expired'));
}
