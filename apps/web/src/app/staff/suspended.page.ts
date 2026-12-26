import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { EmptyState } from '@rivecore/ui';
import { StaffAuth, TranslatePipe } from '@rivecore/web-core';

/** What the owner of a suspended clinic sees (docs 10.3). */
@Component({
  selector: 'rc-suspended-page',
  imports: [EmptyState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'main', class: 'rc-narrow' },
  template: `
    <h1 class="rc-page-title">{{ 'staff.suspended.title' | t }}</h1>
    <rc-empty-state icon="lock" [heading]="'staff.suspended.heading' | t" [text]="'staff.suspended.text' | t">
      <button type="button" class="rc-btn" (click)="auth.signOut()">{{ 'app.signOut' | t }}</button>
    </rc-empty-state>
  `,
})
export default class SuspendedPage {
  protected readonly auth = inject(StaffAuth);
}
