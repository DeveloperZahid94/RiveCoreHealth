import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import type { AuditList } from '@rivecore/contracts';
import { Alert, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { ACTION_LABEL } from './labels';
import { PlatformApi } from './platform-api';

/** What the platform team did, newest first; for one clinic or for all. */
@Component({
  selector: 'rc-audit-table',
  imports: [Alert, DatePipe, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (failed(); as message) {<rc-alert>{{ message }}</rc-alert>}
    <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.audit.title' | t" [attr.aria-busy]="busy()">
      <table class="rc-table">
        <thead><tr>
          <th scope="col">{{ 'platform.audit.when' | t }}</th><th scope="col">{{ 'platform.audit.what' | t }}</th>
          @if (!clinic()) {<th scope="col">{{ 'platform.audit.clinic' | t }}</th>}
          <th scope="col">{{ 'platform.audit.who' | t }}</th><th scope="col">{{ 'platform.audit.reason' | t }}</th>
        </tr></thead>
        <tbody>
          @for (row of rows(); track row.id) {
            <tr><td>{{ row.at | date: 'd MMM y, HH:mm' }}</td><td>{{ labels[row.action] ?? row.action | t }}</td>
              @if (!clinic()) {<td>{{ row.clinic }}</td>}
              <td>{{ row.admin ?? ('platform.audit.commandLine' | t) }}</td><td>{{ row.reason }}</td></tr>
          }
        </tbody>
      </table>
    </div>
    @if (next()) {<div><button type="button" class="rc-btn" [disabled]="busy()" (click)="more()">{{ 'platform.more' | t }}</button></div>}
  `,
})
export class AuditTable {
  readonly clinic = input<string>();
  /** Change it to load again. */
  readonly version = input(0);
  protected readonly labels = ACTION_LABEL;
  protected readonly rows = signal<AuditList['items']>([]);
  protected readonly next = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly failed = signal('');
  private readonly api = inject(PlatformApi);

  constructor() {
    effect(() => {
      this.version();
      void this.load(this.clinic());
    });
  }
  protected more = () => this.load(this.clinic(), this.next() ?? undefined);
  private async load(clinic?: string, cursor?: string): Promise<void> {
    this.busy.set(true);
    this.failed.set('');
    try {
      const page = await this.api.audit(clinic, cursor);
      this.rows.update((all) => (cursor ? [...all, ...page.items] : page.items));
      this.next.set(page.nextCursor);
    } catch (e) {
      this.failed.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
}
