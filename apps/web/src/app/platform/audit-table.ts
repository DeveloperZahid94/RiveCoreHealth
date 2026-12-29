import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { LoadState, Pager, TableCards } from '@rivecore/ui';
import { serverPages, TranslatePipe } from '@rivecore/web-core';
import { ACTION_LABEL } from './labels';
import { PlatformApi } from './platform-api';

/** What the platform team did, newest first; for one clinic or for all. */
@Component({
  selector: 'rc-audit-table',
  imports: [DatePipe, LoadState, Pager, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <rc-load-state [of]="list.data" />
    @if (list.data.hasValue()) {
    <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.audit.title' | t">
      <table class="rc-table">
        <thead><tr>
          <th scope="col">{{ 'platform.audit.when' | t }}</th><th scope="col">{{ 'platform.audit.what' | t }}</th>
          @if (!clinic()) {<th scope="col">{{ 'platform.audit.clinic' | t }}</th>}
          <th scope="col">{{ 'platform.audit.who' | t }}</th><th scope="col">{{ 'platform.audit.reason' | t }}</th>
        </tr></thead>
        <tbody>
          @for (row of list.rows(); track row.id) {
            <tr><td>{{ row.at | date: 'd MMM y, HH:mm' }}</td><td>{{ labels[row.action] ?? row.action | t }}</td>
              @if (!clinic()) {<td>{{ row.clinic }}</td>}
              <td>{{ row.admin ?? ('platform.audit.commandLine' | t) }}</td><td>{{ row.reason }}</td></tr>
          }
        </tbody>
      </table>
    </div>
    <rc-pager [of]="list" />
    }
  `,
})
export class AuditTable {
  readonly clinic = input<string>();
  /** Change it to load again. */
  readonly version = input(0);
  protected readonly labels = ACTION_LABEL;
  private readonly api = inject(PlatformApi);
  protected readonly list = serverPages({ params: () => ({ clinic: this.clinic(), version: this.version() }), load: (p, at) => this.api.audit(p.clinic, at.cursor ?? undefined) });
}
