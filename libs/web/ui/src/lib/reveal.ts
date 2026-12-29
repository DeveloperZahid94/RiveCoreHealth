import { ChangeDetectionStrategy, Component, contentChild, effect, ElementRef, input, signal } from '@angular/core';
import { InputDirective } from './field';
import { Icon } from './icon';

/** Around a password in an rc-field: a button to see what was typed. */
@Component({
  selector: 'rc-reveal',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<ng-content /><button type="button" (click)="shown.set(!shown())"><rc-icon [name]="shown() ? 'eyeOff' : 'eye'" /><span class="rc-spoken">{{ shown() ? hide() : show() }}</span></button>`,
  styles: `
    :host { position: relative; display: grid; --rc-input-end: calc(var(--rc-target) + var(--rc-space-1)); }
    button { position: absolute; inset-block: 0; inset-inline-end: 0; display: grid; place-items: center; inline-size: var(--rc-target); min-block-size: var(--rc-target); padding: 0; border: 0; border-radius: var(--rc-radius); background: none; color: var(--rc-text-muted); cursor: pointer; }
    button:hover { color: var(--rc-text); } button:focus-visible { outline-offset: -4px; }
  `,
})
export class Reveal {
  /** What the button says. */
  readonly show = input.required<string>();
  readonly hide = input.required<string>();
  protected readonly shown = signal(false);
  private readonly field = contentChild.required<InputDirective, ElementRef<HTMLInputElement>>(InputDirective, { read: ElementRef });
  constructor() {
    effect(() => { this.field().nativeElement.type = this.shown() ? 'text' : 'password'; });
  }
}
