import { DestroyRef, DOCUMENT, inject, Injectable, InjectionToken, signal } from '@angular/core';
import { type CanDeactivateFn, NavigationStart, Router } from '@angular/router';
import { I18n } from './i18n';

/** Opens an address with a full page load. Replaced in tests. */
export const PAGE_LOAD = new InjectionToken<(url: string) => void>('PAGE_LOAD', {
  factory: () => (url) => location.assign(url),
});

/**
 * Reception leaves the app open all day. When the API reports a newer release, the next
 * navigation loads the new version, unless something is unsaved (docs 10.11).
 */
@Injectable({ providedIn: 'root' })
export class UpdateService {
  readonly available = signal(false);
  private readonly router = inject(Router);
  private readonly load = inject(PAGE_LOAD);
  private readonly mine = Number(inject(DOCUMENT).querySelector<HTMLMetaElement>('meta[name=rc-build]')?.content ?? 0);
  private readonly i18n = inject(I18n);
  private readonly work = new Set<() => boolean>();

  readonly unsaved = () => [...this.work].some((isUnsaved) => isUnsaved());

  start(): void {
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationStart && this.available() && !this.unsaved()) this.load(e.url);
    });
  }
  /** Build number seen on an API response. 0 on either side means development. */
  seen(build: number): void {
    if (this.mine > 0 && build > this.mine) this.available.set(true);
  }
  /** Asks `isUnsaved` before anything would throw work away. Call the returned function to stop. */
  watchUnsaved(isUnsaved: () => boolean): () => void {
    this.work.add(isUnsaved);
    return () => void this.work.delete(isUnsaved);
  }
  /** True when nothing is unsaved, or the person agrees to lose it. */
  mayLeave(): boolean {
    if (!this.unsaved()) return true;
    if (!confirm(this.i18n.t('app.unsaved'))) return false;
    this.work.clear(); // asked once, also when the way leads through a redirect
    return true;
  }
  reload(): void {
    this.load(this.router.url);
  }
}

/** In a page's constructor: `protectUnsaved(() => this.form.dirty)`. Its route needs `canDeactivate: [mayLeave]`. */
export function protectUnsaved(isUnsaved: () => boolean): void {
  inject(DestroyRef).onDestroy(inject(UpdateService).watchUnsaved(isUnsaved));
}
export const mayLeave: CanDeactivateFn<unknown> = () => inject(UpdateService).mayLeave();
