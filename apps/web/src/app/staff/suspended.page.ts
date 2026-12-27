import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { EmptyState } from '@rivecore/ui';
import { StaffAuth, TranslatePipe } from '@rivecore/web-core';
import { CopiesView } from './copies/copies';

/** What the owner of a suspended clinic sees (docs 10.3). The data stays theirs: they can take a copy. */
@Component({
  selector: 'rc-suspended-page',
  imports: [CopiesView, EmptyState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'main', class: 'rc-stack' },
  template: `
    <h1 class="rc-page-title">{{ 'staff.suspended.title' | t }}</h1>
    <rc-empty-state icon="lock" [heading]="'staff.suspended.heading' | t" [text]="'staff.suspended.text' | t">
      <button type="button" class="rc-btn" (click)="auth.signOut()">{{ 'app.signOut' | t }}</button>
    </rc-empty-state>
    <section class="rc-card rc-stack"><h2>{{ 'staff.copies.title' | t }}</h2><rc-copies [patients]="false" /></section>
  `,
  styles: `:host { max-inline-size: 52rem; margin-inline: auto; padding: var(--rc-space-4); }`,
})
export default class SuspendedPage {
  protected readonly auth = inject(StaffAuth);
}
