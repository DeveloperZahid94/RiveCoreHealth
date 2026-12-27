import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslatePipe } from '@rivecore/web-core';
import { Tab } from '@rivecore/ui';
import { BranchPicker } from '../branch-picker';
import { ClinicStore } from '../clinic.store';

/** Links between the pages of the front desk; each page brings its own heading. */
@Component({
  selector: 'rc-appointments-page',
  imports: [BranchPicker, RouterLink, RouterLinkActive, RouterOutlet, Tab, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="top">
      <nav class="rc-tabs" [attr.aria-label]="'staff.nav.appointments' | t">
        <a routerLink="/appointments" rcTab routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ paths: 'exact', queryParams: 'ignored', fragment: 'ignored', matrixParams: 'ignored' }">{{ 'staff.calendar.title' | t }}</a>
        <a routerLink="/appointments/queue" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.queue.title' | t }}</a>
        <a routerLink="/appointments/reminders" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.reminders.title' | t }}</a>
        <a routerLink="/appointments/recalls" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.recalls.title' | t }}</a>
        @if (store.online()) {<a routerLink="/appointments/online" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.online.tab' | t }}</a>}
      </nav>
      <rc-branch-picker />
    </div>
    <router-outlet />
  `,
  styles: `
    .top { display: flex; flex-wrap: wrap-reverse; align-items: start; gap: var(--rc-space-3); }
    nav { flex: 1 1 20rem; min-inline-size: 0; }
  `,
})
export default class AppointmentsPage {
  protected readonly store = inject(ClinicStore);
}
