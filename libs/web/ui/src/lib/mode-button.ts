import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { ColorMode, TranslatePipe } from '@rivecore/web-core';
import { Icon } from './icon';

/** Switches between light and dark: `<rc-mode-button />`, or `[named]="true"` with its words beside it. It takes the colour of what is around it. */
@Component({
  selector: 'rc-mode-button',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<button type="button" [class.named]="named()" [title]="label() | t" [attr.aria-label]="label() | t" (click)="mode.toggle()"><rc-icon [name]="mode.dark() ? 'sun' : 'moon'" />@if (named()) {<span>{{ label() | t }}</span>}</button>`,
  styles: `
    :host { display: inline-flex; flex: none; } button { display: inline-flex; align-items: center; justify-content: center; gap: var(--rc-space-3); min-inline-size: var(--rc-target); min-block-size: var(--rc-target); padding: 0; border: 0; border-radius: var(--rc-radius-pill); background: transparent; color: inherit; font: inherit; cursor: pointer; }
    @media (hover: hover) { button:hover { background: color-mix(in srgb, currentcolor 12%, transparent); } } .named { justify-content: flex-start; inline-size: 100%; padding-inline: var(--rc-space-3); border-radius: var(--rc-radius); font-weight: 550; }
    @media print { :host { display: none; } }
  `,
})
export class ModeButton {
  readonly named = input(false);
  protected readonly mode = inject(ColorMode);
  protected label = () => (this.mode.dark() ? 'app.toLight' : 'app.toDark');
}
