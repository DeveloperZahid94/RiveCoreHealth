import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslatePipe } from '@rivecore/web-core';
import { BranchPicker } from '../branch-picker';

/** Links between the pages of the front desk; each page brings its own heading. */
@Component({
  selector: 'rc-appointments-page',
  imports: [BranchPicker, RouterLink, RouterLinkActive, RouterOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="top">
      <nav class="rc-tabs" [attr.aria-label]="'staff.nav.appointments' | t">
        <a routerLink="/appointments" routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ paths: 'exact', queryParams: 'ignored', fragment: 'ignored', matrixParams: 'ignored' }">{{ 'staff.calendar.title' | t }}</a>
        <a routerLink="/appointments/queue" routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.queue.title' | t }}</a>
        <a routerLink="/appointments/reminders" routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.reminders.title' | t }}</a>
        <a routerLink="/appointments/recalls" routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.recalls.title' | t }}</a>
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
export default class AppointmentsPage {}
