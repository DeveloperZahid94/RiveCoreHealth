import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService, TranslatePipe } from '@rivecore/web-core';
import { Icon } from './icon';

@Component({
  selector: 'rc-toasts',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-live="polite" [attr.aria-label]="'app.notifications' | t">
      @for (toast of service.toasts(); track toast.id) {
        <div [class]="'toast ' + toast.kind">
          <rc-icon [name]="icons[toast.kind]" />
          <p>{{ toast.text }}</p>
          <button type="button" class="rc-btn rc-btn-quiet rc-btn-icon" [attr.aria-label]="'app.dismiss' | t" (click)="service.dismiss(toast.id)">
            <rc-icon name="close" />
          </button>
        </div>
      }
    </section>
  `,
  styles: `
    section { position: fixed; inset-block-end: calc(var(--rc-space-4) + var(--rc-dock, 0px)); inset-inline-end: var(--rc-space-4); z-index: 40; display: grid; gap: var(--rc-space-2); inline-size: min(24rem, calc(100vw - 2 * var(--rc-space-4))); }
    .toast { display: flex; align-items: center; gap: var(--rc-space-3); padding-inline-start: var(--rc-space-4); background: var(--rc-surface-raised); border: 1px solid currentcolor; border-radius: var(--rc-radius-card); box-shadow: var(--rc-shadow-2); }
    p { flex: 1; padding-block: var(--rc-space-3); color: var(--rc-text); }
    .success { color: var(--rc-success); } .error { color: var(--rc-danger); } .info { color: var(--rc-info); }
  `,
})
export class Toasts {
  protected readonly service = inject(ToastService);
  protected readonly icons = { success: 'check', error: 'alert', info: 'info' } as const;
}
