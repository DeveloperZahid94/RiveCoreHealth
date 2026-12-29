import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@rivecore/web-core';
import { Icon } from './icon';

/** A message that stays on the page. Errors and warnings are announced. */
@Component({
  selector: 'rc-alert',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': 'kind()', '[attr.role]': "kind() === 'info' || kind() === 'success' ? 'status' : 'alert'" },
  template: `<rc-icon [name]="icon()" /><div><ng-content />@if (requestId(); as id) {<small>{{ 'error.reference' | t: { id } }}</small>}</div>`,
  styles: `
    :host { display: flex; gap: var(--rc-space-3); padding: var(--rc-space-3) var(--rc-space-4); border: 1px solid color-mix(in srgb, currentcolor 28%, transparent); border-radius: calc(var(--rc-radius) + 2px); overflow-wrap: anywhere; }
    div { flex: 1; min-inline-size: 0; }
    small { display: block; margin-block-start: var(--rc-space-1); font-size: var(--rc-text-xs); }
    :host(.danger) { background: var(--rc-danger-soft); color: var(--rc-danger); }
    :host(.warning) { background: var(--rc-warning-soft); color: var(--rc-warning); }
    :host(.success) { background: var(--rc-success-soft); color: var(--rc-success); }
    :host(.info) { background: var(--rc-info-soft); color: var(--rc-info); }
  `,
})
export class Alert {
  readonly kind = input<'danger' | 'warning' | 'success' | 'info'>('danger');
  readonly requestId = input<string>();
  protected readonly icon = computed(() => (this.kind() === 'success' ? 'check' : this.kind() === 'info' ? 'info' : 'alert'));
}
