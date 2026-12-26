import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { type NavItem, NotFoundPage, Shell } from '@rivecore/ui';
import { accountPage, authPages, provideAreaAuth } from '@rivecore/web-auth';
import { I18n, signedIn, StaffAuth } from '@rivecore/web-core';
import { ClinicStore, clinicLoaded } from './clinic.store';
import en from './en.json';

const nav: NavItem[] = [{ label: 'staff.nav.today', link: '/', icon: 'calendar', exact: true }];

const routes: Routes = [
  {
    path: '',
    providers: [provideAreaAuth(StaffAuth), provideEnvironmentInitializer(() => inject(I18n).add(en))],
    children: [
      ...authPages,
      { path: 'suspended', canActivate: [signedIn], loadComponent: () => import('./suspended.page') },
      {
        path: '',
        canActivate: [signedIn],
        children: [
          {
            path: '',
            component: Shell,
            canActivate: [clinicLoaded],
            data: { nav },
            resolve: { area: () => inject(ClinicStore).clinic()?.name },
            children: [{ path: '', pathMatch: 'full', loadComponent: () => import('./today.page') }, accountPage],
          },
        ],
      },
      { path: '**', component: NotFoundPage },
    ],
  },
];
export default routes;
