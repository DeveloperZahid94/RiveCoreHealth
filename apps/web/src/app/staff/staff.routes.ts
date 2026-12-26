import { computed, inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { type NavItem, NotFoundPage, Shell } from '@rivecore/ui';
import { accountPage, authPages, provideAreaAuth } from '@rivecore/web-auth';
import { I18n, signedIn, StaffAuth } from '@rivecore/web-core';
import { allowed, ClinicStore, clinicLoaded } from './clinic.store';
import en from './en.json';

const managesSomething = (s: ClinicStore) => s.can('settings.manage') || s.can('staff.manage');
/** Items appear only if the role and plan allow them (docs 7.4). */
function navigation() {
  const store = inject(ClinicStore);
  return computed((): NavItem[] => [
    { label: 'staff.nav.today', link: '/', icon: 'calendar', exact: true },
    ...(managesSomething(store) ? [{ label: 'staff.nav.settings', link: '/settings', icon: 'settings' } as const] : []),
  ]);
}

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
            // Signals, so the frame follows a new name or role.
            resolve: { area: () => inject(ClinicStore).name, nav: navigation },
            children: [
              { path: '', pathMatch: 'full', loadComponent: () => import('./today.page') },
              { path: 'settings', canActivate: [allowed(managesSomething)], loadChildren: () => import('./settings/settings.routes') },
              accountPage,
            ],
          },
        ],
      },
      { path: '**', component: NotFoundPage },
    ],
  },
];
export default routes;
