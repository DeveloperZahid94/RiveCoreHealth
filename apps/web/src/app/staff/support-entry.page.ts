import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Alert } from '@rivecore/ui';
import { StaffAuth, TranslatePipe } from '@rivecore/web-core';

/** Where the console sends a support guest, with a code that works once and for one minute. */
@Component({
  selector: 'rc-support-entry-page',
  imports: [Alert, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'main', class: 'rc-narrow' },
  template: `<h1 class="rc-page-title">{{ 'staff.guest.title' | t }}</h1>@if (failed()) {<rc-alert>{{ failed() }}</rc-alert>} @else {<p role="status">{{ 'app.loading' | t }}</p>}`,
})
export default class SupportEntryPage {
  protected readonly failed = signal('');
  constructor() {
    const router = inject(Router), auth = inject(StaffAuth), code = inject(ActivatedRoute).snapshot.fragment ?? '';
    history.replaceState(null, '', location.pathname); // the code does not stay in the address
    auth.enterAsGuest(code).then(() => router.navigateByUrl('/', { replaceUrl: true }), (e: Error) => this.failed.set(e.message));
  }
}
