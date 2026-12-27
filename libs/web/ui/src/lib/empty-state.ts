import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Icon, type IconName } from './icon';

/** Says what belongs here; project the first action into it. */
@Component({
  selector: 'rc-empty-state',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-icon [name]="icon()" />
    @if (whole()) {<h1>{{ heading() }}</h1>} @else {<h2>{{ heading() }}</h2>}
    <p>{{ text() }}</p>
    <ng-content />
  `,
  styles: `
    :host { display: grid; justify-items: center; gap: var(--rc-space-3); padding: var(--rc-space-12) var(--rc-space-4); text-align: center; background: var(--rc-surface-raised); border: 1px dashed var(--rc-border-strong); border-radius: var(--rc-radius-card); }
    rc-icon { font-size: var(--rc-text-2xl); color: var(--rc-brand); }
    h1, h2 { font-size: var(--rc-text-lg); }
    p { max-inline-size: 52ch; color: var(--rc-text-muted); }
  `,
})
export class EmptyState {
  readonly icon = input<IconName>('info');
  readonly heading = input.required<string>();
  readonly text = input.required<string>();
  /** It is all there is on the page, so its heading is the page's. */
  readonly whole = input(false);
}
