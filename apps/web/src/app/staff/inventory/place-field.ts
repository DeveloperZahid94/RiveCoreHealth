import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Field, InputDirective } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import type { Places } from './stock-text';

/** From which place. Only there when the branch has more than one. */
@Component({
  selector: 'rc-place-field',
  imports: [Field, InputDirective, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = places();
    @if (p.here().length > 1) {
      <rc-field [label]="label() | t"><select #s rcInput [disabled]="fixed()" (change)="p.choose(s.value)">@for (l of p.here(); track l.id) {<option [value]="l.id" [selected]="l.id === p.id()">{{ l.name }}</option>}</select></rc-field>
    }
  `,
})
export class PlaceField {
  readonly places = input.required<Places>();
  readonly label = input('staff.stock.place');
  /** While lines are chosen: their batches are in this place. */
  readonly fixed = input(false);
}
