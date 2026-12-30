import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { type NavigationError, RedirectCommand, Router } from '@angular/router';
import { ApiError, ConnectionService, I18n, PAGE_LOAD, ToastService, TranslatePipe } from '@rivecore/web-core';
import { EmptyState } from './empty-state';

/** Shown when the first page cannot open, for example because the server cannot be reached. */
@Component({
  selector: 'rc-load-failed-page',
  imports: [EmptyState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'main', class: 'rc-narrow' },
  template: `
    <rc-empty-state icon="alert" [heading]="(stopped() ? 'app.stopped.title' : 'app.loadFailed.title') | t" [text]="stopped() || ('app.loadFailed.text' | t)">
      <button type="button" class="rc-btn rc-btn-primary" (click)="load(url() ?? '/')">{{ 'app.retry' | t }}</button>
    </rc-empty-state>
  `,
})
export class LoadFailedPage {
  /** The page that was asked for. */
  readonly url = input<string>();
  protected readonly load = inject(PAGE_LOAD);
  protected readonly stopped = inject(ConnectionService).stopped;
}

/** A page that cannot open never leaves a blank screen, and never throws away the page that is open. */
export function onNavigationError(e: NavigationError): RedirectCommand | void {
  const router = inject(Router);
  if (router.navigated) {
    inject(ToastService).error(e.error instanceof ApiError ? e.error.message : inject(I18n).t('app.loadFailed.title'));
    return;
  }
  return new RedirectCommand(router.createUrlTree(['/unavailable'], { queryParams: { url: e.url } }), { skipLocationChange: true });
}
