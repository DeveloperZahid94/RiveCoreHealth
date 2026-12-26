import { DOCUMENT, inject, Injectable, InjectionToken, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';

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
  private readonly unsaved = new Set<object>();

  start(): void {
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationStart && this.available() && !this.unsaved.size) this.load(e.url);
    });
  }
  /** Build number seen on an API response. 0 on either side means development. */
  seen(build: number): void {
    if (this.mine > 0 && build > this.mine) this.available.set(true);
  }
  /** Marks work in progress. Call the returned function once it is saved or abandoned. */
  holdUnsaved(): () => void {
    const hold = {};
    this.unsaved.add(hold);
    return () => void this.unsaved.delete(hold);
  }
  reload(): void {
    this.load(this.router.url);
  }
}
