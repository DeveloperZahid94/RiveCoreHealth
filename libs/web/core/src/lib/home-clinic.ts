import { DOCUMENT, inject, InjectionToken } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { AREA_AUTH } from './realm-auth';

/** The clinic whose website opens at the bare address, or null. The web server writes its setting HOME_CLINIC into the page (docs 11.10). */
export const HOME_CLINIC = new InjectionToken<string | null>('HOME_CLINIC', {
  factory: () => {
    const slug = inject(DOCUMENT).querySelector<HTMLMetaElement>('meta[name=rc-home]')?.content ?? '';
    return /^[a-z0-9-]{3,50}$/.test(slug) ? slug : null;
  },
});

/** Who opens the bare address and is not signed in is a visitor. Only then: a session that ends later leads to the sign-in page. */
export const websiteFirst: CanActivateFn = async (_route, state) => {
  const slug = inject(HOME_CLINIC), router = inject(Router), auth = inject(AREA_AUTH);
  if (!slug || router.navigated || state.url.split(/[?#]/)[0] !== '/') return true;
  return (await auth.ready()) || router.createUrlTree(['/c', slug]);
};
