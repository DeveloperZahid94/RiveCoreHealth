import { ChangeDetectionStrategy, Component, contentChild, Directive, effect, input, signal } from '@angular/core';
import { Icon } from './icon';

let seq = 0;

/** Marks the control inside <rc-field>, which gives it its id and accessibility attributes. */
@Directive({
  selector: '[rcInput]',
  host: {
    class: 'rc-input',
    '[id]': 'id',
    '[attr.aria-invalid]': 'invalid() || null',
    '[attr.aria-describedby]': 'describedBy() || null',
    '[attr.aria-required]': 'required() || null',
  },
})
export class InputDirective {
  readonly id = `rc-input-${++seq}`;
  readonly invalid = signal(false);
  readonly required = signal(false);
  readonly describedBy = signal('');
}

/**
 * <rc-field label="Phone" hint="With country code" [error]="...">
 *   <input rcInput type="tel" [formControl]="phone" />
 * </rc-field>
 */
@Component({
  selector: 'rc-field',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label [attr.for]="control().id">{{ label() }}@if (required()) {<span aria-hidden="true"> *</span>}</label>
    <ng-content />
    @if (hint()) {<p class="hint" [id]="control().id + '-hint'">{{ hint() }}</p>}
    @if (error()) {<p class="error" [id]="control().id + '-error'"><rc-icon name="alert" />{{ error() }}</p>}
  `,
  styles: `
    :host { display: grid; align-content: start; gap: var(--rc-space-1); }
    label { font-weight: 600; }
    .hint { color: var(--rc-text-muted); font-size: var(--rc-text-xs); }
    .error { display: flex; gap: var(--rc-space-1); color: var(--rc-danger); }
  `,
})
export class Field {
  readonly label = input.required<string>();
  readonly hint = input('');
  readonly error = input<string | null | undefined>('');
  readonly required = input(false);
  protected readonly control = contentChild.required(InputDirective);

  constructor() {
    effect(() => {
      const c = this.control();
      c.invalid.set(!!this.error());
      c.required.set(this.required());
      c.describedBy.set([this.error() && `${c.id}-error`, this.hint() && `${c.id}-hint`].filter(Boolean).join(' '));
    });
  }
}
