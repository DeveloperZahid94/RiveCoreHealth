import { isDevMode } from '@angular/core';
import type { Routes } from '@angular/router';
import { LoadFailedPage } from '@rivecore/ui';

/**
 * One app, three areas (docs 2.6). Each is its own lazy bundle: a patient's phone never
 * downloads staff or Super Admin code. Guards are for usability; the API decides access.
 */
export const appRoutes: Routes = [
  { path: 'platform', loadChildren: () => import('./platform/platform.routes') },
  { path: 'c/:slug', loadChildren: () => import('./portal/portal.routes') },
  { path: 'gallery', canMatch: [() => isDevMode()], loadComponent: () => import('./gallery/gallery.page') },
  { path: 'unavailable', component: LoadFailedPage },
  { path: '', loadChildren: () => import('./staff/staff.routes') },
];
