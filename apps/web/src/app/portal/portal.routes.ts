import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { NotFoundPage } from '@rivecore/ui';
import { AREA_AUTH, I18n, PatientAuth, signedIn, signedOut } from '@rivecore/web-core';
import en from './en.json';
import { clinicOpen } from './portal.store';

// Their files load while the clinic's data does, not after it: that is a second less on a phone.
void import('./frame');
if (/^\/c\/[^/]+\/?$/.test(location.pathname)) void import('./start.page');

const routes: Routes = [
  {
    path: '',
    providers: [{ provide: AREA_AUTH, useExisting: PatientAuth }, provideEnvironmentInitializer(() => inject(I18n).add(en))],
    children: [
      { path: 'closed', loadComponent: () => import('./closed.page') },
      {
        path: '',
        canActivate: [clinicOpen],
        loadComponent: () => import('./frame'),
        children: [
          { path: '', pathMatch: 'full', loadComponent: () => import('./start.page') },
          { path: 'book', loadComponent: () => import('./booking/book.page') },
          { path: 'login', canActivate: [signedOut], loadComponent: () => import('./login.page') },
          {
            path: '',
            canActivate: [signedIn],
            children: [
              { path: 'overview', loadComponent: () => import('./overview.page') },
              { path: 'visits', loadComponent: () => import('./visits.page') },
              { path: 'visits/:id', loadComponent: () => import('./visit.page') },
              { path: 'visits/:id/move', loadComponent: () => import('./booking/move.page') },
              { path: 'records', loadComponent: () => import('./records.page') },
              { path: 'records/rx/:id', loadComponent: () => import('./prescription.page') },
              { path: 'records/bills/:id', loadComponent: () => import('./bill.page') },
              { path: 'me', loadComponent: () => import('./me.page') },
            ],
          },
          { path: '**', component: NotFoundPage },
        ],
      },
    ],
  },
];
export default routes;
