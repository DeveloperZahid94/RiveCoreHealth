import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ConnectionService, TranslatePipe, UpdateService } from '@rivecore/web-core';
import { Icon } from './icon';

/** Connection lost, or a new version is ready. The live region is always present, so changes are announced. */
@Component({
  selector: 'rc-status-bar',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div role="status">
      @if (!connection.online()) {
        <p class="offline"><rc-icon name="alert" />{{ 'status.offline' | t }}</p>
      } @else if (connection.stopped()) {
        <p class="offline"><rc-icon name="pause" />{{ connection.stopped() }}</p>
      } @else if (update.available()) {
        <p class="update"><rc-icon name="info" />{{ 'status.update' | t }}
          <button type="button" class="rc-btn" (click)="update.reload()">{{ 'status.reload' | t }}</button></p>
      }
    </div>
  `,
  styles: `
    :host { position: sticky; inset-block-start: 0; z-index: 30; display: block; }
    p { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: var(--rc-space-2); padding: var(--rc-space-2) var(--rc-space-4); font-weight: 600; }
    .offline { background: var(--rc-warning-soft); color: var(--rc-warning); }
    .update { background: var(--rc-info-soft); color: var(--rc-info); }
  `,
})
export class StatusBar {
  protected readonly connection = inject(ConnectionService);
  protected readonly update = inject(UpdateService);
}
