import { computed, inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { type NavItem, NotFoundPage, Shell } from '@rivecore/ui';
import { accountPage, authPages, provideAreaAuth } from '@rivecore/web-auth';
import { I18n, signedIn, StaffAuth } from '@rivecore/web-core';
import { allowed, ClinicStore, clinicLoaded } from './clinic.store';
import en from './en.json';
import { QuickBar } from './quick-bar';

const managesSomething = (s: ClinicStore) => s.can('settings.manage') || s.can('staff.manage');
/** Items appear only if the role and plan allow them (docs 7.4). */
function navigation() {
  const store = inject(ClinicStore);
  return computed((): NavItem[] => [
    { label: 'staff.nav.today', link: '/', icon: 'calendar', exact: true },
    ...(store.schedules() ? [{ label: 'staff.nav.appointments', link: '/appointments', icon: 'clock' } as const] : []),
    ...(store.can('patient.view') ? [{ label: 'staff.nav.patients', link: '/patients', icon: 'user' } as const] : []),
    ...(managesSomething(store) ? [{ label: 'staff.nav.settings', link: '/settings', icon: 'settings' } as const] : []),
  ]);
}

const routes: Routes = [
  {
    path: '',
    providers: [provideAreaAuth(StaffAuth), provideEnvironmentInitializer(() => inject(I18n).add(en))],
    children: [
      ...authPages,
      { path: 'visit', loadComponent: () => import('./visit.page') },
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
            data: { tools: QuickBar },
            resolve: { area: () => inject(ClinicStore).name, nav: navigation },
            children: [
              { path: '', pathMatch: 'full', loadComponent: () => import('./today.page') },
              { path: 'patients', canActivate: [allowed((s) => s.can('patient.view'))], loadChildren: () => import('./patients/patients.routes') },
              { path: 'appointments', canActivate: [allowed((s) => s.schedules())], loadChildren: () => import('./appointments/appointments.routes') },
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
