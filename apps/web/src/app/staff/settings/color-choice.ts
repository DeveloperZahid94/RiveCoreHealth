import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RX_COLORS_LIST, type RxColor } from '@rivecore/contracts';
import { TranslatePipe } from '@rivecore/web-core';
import { RX_COLORS } from '@rivecore/web-paper';

const COLOR: Record<RxColor, string> = { teal: 'staff.rxDesign.teal', ocean: 'staff.rxDesign.ocean', violet: 'staff.rxDesign.violet', rose: 'staff.rxDesign.rose', forest: 'staff.rxDesign.forest', gold: 'staff.rxDesign.gold' };

/** The colours of the clinic's paper: `<rc-color-choice [value]="color()" (chosen)="color.set($event)" />` */
@Component({
  selector: 'rc-color-choice',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset class="rc-card"><legend>{{ 'staff.rxDesign.color' | t }}</legend><div class="colors">
      @for (c of colors; track c) {<label class="color"><input type="radio" name="color" [value]="c" [checked]="c === value()" (change)="chosen.emit(c)" /><span [style.background]="'linear-gradient(135deg, ' + tone[c].glow + ', ' + tone[c].main + ' 45%, ' + tone[c].deep + ')'"></span>{{ label[c] | t }}</label>}</div></fieldset>
  `,
  styles: `
    :host { display: block; } fieldset { min-inline-size: 0; margin: 0; border: 1px solid var(--rc-border); } legend { float: inline-start; inline-size: 100%; margin-block-end: var(--rc-space-3); padding: 0; font-weight: 600; } legend + * { clear: both; }
    .colors { display: flex; flex-wrap: wrap; gap: var(--rc-space-2) var(--rc-space-3); } .color { display: flex; align-items: center; gap: var(--rc-space-2); min-block-size: var(--rc-target); padding-inline: var(--rc-space-2) var(--rc-space-3); border: 2px solid var(--rc-border); border-radius: var(--rc-radius-pill); cursor: pointer; }
    .color:has(:checked) { border-color: var(--rc-brand); font-weight: 600; } .color:has(:focus-visible) { outline: 3px solid var(--rc-brand); outline-offset: 3px; } .color input { position: absolute; opacity: 0; } .color span { inline-size: 26px; block-size: 26px; border-radius: 50%; }
  `,
})
export class ColorChoice {
  readonly value = input.required<RxColor>();
  readonly chosen = output<RxColor>();
  protected readonly colors = RX_COLORS_LIST;
  protected readonly tone = RX_COLORS;
  protected readonly label = COLOR;
}
