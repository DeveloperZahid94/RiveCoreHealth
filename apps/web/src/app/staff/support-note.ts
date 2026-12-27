import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Alert } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { AdministrationApi } from './administration-api';

/** On the owner's Today page: support asks to look in, or is looking. */
@Component({
  selector: 'rc-support-note',
  imports: [Alert, DatePipe, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `@for (r of open(); track r.id) {
    @if (r.status === 'asked') {<rc-alert kind="warning">{{ 'staff.today.support' | t: { name: r.admin } }} <a routerLink="/settings/support">{{ 'staff.today.supportOpen' | t }}</a></rc-alert>}
    @else {<rc-alert kind="info">{{ 'staff.today.supportGiven' | t: { name: r.admin, time: (r.expiresAt | date: 'HH:mm') ?? '' } }} <a routerLink="/settings/support">{{ 'staff.today.supportSee' | t }}</a></rc-alert>}
  }`,
  styles: `:host:empty { display: none; }`,
})
export class SupportNote {
  private readonly api = inject(AdministrationApi);
  private readonly requests = resource({ loader: () => this.api.support() });
  protected readonly open = computed(() => (this.requests.hasValue() ? this.requests.value().filter((r) => r.status === 'asked' || r.status === 'given') : []));
}
