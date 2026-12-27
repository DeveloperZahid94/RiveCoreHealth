import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Alert } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { BranchStore } from './branch.store';
import { onLiveChange } from './live';
import { PortalDeskApi } from './portal-api';

/** On the Today page: something from the portal waits for an answer. */
@Component({
  selector: 'rc-online-note',
  imports: [Alert, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (count()) {<rc-alert kind="info">{{ 'staff.today.online' | t: { n: count() } }} <a routerLink="/appointments/online">{{ 'staff.today.openOnline' | t }}</a></rc-alert>}`,
})
export class OnlineNote {
  private readonly branch = inject(BranchStore);
  private readonly api = inject(PortalDeskApi);
  private readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.inbox(params) });
  protected readonly count = computed(() => (this.data.hasValue() ? this.data.value().requests.length + this.data.value().people.length : 0));
  constructor() {
    onLiveChange(this.branch.id, ['portal.changed'], () => this.data.reload());
  }
}
