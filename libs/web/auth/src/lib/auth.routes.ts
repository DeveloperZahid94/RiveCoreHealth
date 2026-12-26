import { inject, provideEnvironmentInitializer, type Type } from '@angular/core';
import type { Route, Routes } from '@angular/router';
import { AREA_AUTH, I18n, type RealmAuth, signedOut } from '@rivecore/web-core';
import en from '../en.json';

/** For the area's top route: its session and the texts of the shared pages. */
export const provideAreaAuth = (auth: Type<RealmAuth>) => [
  { provide: AREA_AUTH, useExisting: auth },
  provideEnvironmentInitializer(() => inject(I18n).add(en)),
];

/** Pages before sign-in, without the shell. */
export const authPages: Routes = [
  { path: 'login', canActivate: [signedOut], loadComponent: () => import('./sign-in.page') },
  { path: 'forgot-password', loadComponent: () => import('./forgot-password.page') },
  { path: 'set-password', loadComponent: () => import('./set-password.page') },
];
/** Inside the shell. */
export const accountPage: Route = { path: 'account', loadComponent: () => import('./account.page') };
