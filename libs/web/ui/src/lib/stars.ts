import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslatePipe } from '@rivecore/web-core';

/** How many of five stars. `<rc-stars [value]="4" />` */
@Component({
  selector: 'rc-stars',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="rc-spoken">{{ 'app.stars' | t: { n: value() } }}</span>@for (n of [1, 2, 3, 4, 5]; track n) {<svg viewBox="0 0 24 24" aria-hidden="true" [class.on]="n <= round(value())"><path d="m12 3 2.700 5.800 6.300.8-4.600 4.400 1.200 6.200L12 17.200l-5.600 3 1.200-6.200L3 9.600l6.300-.8Z" /></svg>}`,
  styles: `:host { display: inline-flex; gap: 2px; color: var(--rc-star); } svg { inline-size: 1.15em; block-size: 1.15em; fill: none; stroke: currentcolor; stroke-width: 1.6; stroke-linejoin: round; } .on { fill: currentcolor; }`,
})
export class Stars {
  readonly value = input.required<number>();
  protected readonly round = Math.round;
}
