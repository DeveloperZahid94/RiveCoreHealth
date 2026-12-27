import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { RxLine } from '@rivecore/contracts';
import { TranslatePipe } from '@rivecore/web-core';
import { DirectionsPipe } from './clinical-text';

/** The medicines of a prescription, to read or print. */
@Component({
  selector: 'rc-rx-lines',
  imports: [DirectionsPipe, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol>
      @for (l of lines(); track l.id) {
        <li><strong>{{ l.name }}</strong><br />{{ l | directions }}<br />{{ 'staff.rx.quantityOf' | t: { n: l.quantity } }}@if (l.instructions) {<br />{{ l.instructions }}}
          @if (l.overrideReason) {<br /><em>{{ 'staff.rx.allergyKnown' | t: { names: l.allergies.join(', '), reason: l.overrideReason } }}</em>}</li>
      }
    </ol>
  `,
  styles: `ol { display: grid; gap: var(--rc-space-3); margin: 0; padding-inline-start: var(--rc-space-6); } li { overflow-wrap: anywhere; break-inside: avoid; }`,
})
export class RxLines {
  readonly lines = input.required<readonly RxLine[]>();
}
