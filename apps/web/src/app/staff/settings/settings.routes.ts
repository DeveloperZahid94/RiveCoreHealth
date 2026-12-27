import { inject, provideEnvironmentInitializer } from '@angular/core';
import { Router, type Routes } from '@angular/router';
import { I18n, mayLeave } from '@rivecore/web-core';
import { allowed, ClinicStore } from '../clinic.store';
import en from './en.json';
import SettingsPage from './settings.page';

const clinic = allowed((s) => s.managesClinic());
const settings = allowed((s) => s.can('settings.manage'));
const staff = allowed((s) => s.can('staff.manage'));

const routes: Routes = [
  {
    path: '',
    component: SettingsPage,
    providers: [provideEnvironmentInitializer(() => inject(I18n).add(en))],
    children: [
      { path: '', pathMatch: 'full', canActivate: [() => inject(Router).createUrlTree([inject(ClinicStore).managesClinic() ? '/settings/clinic' : '/settings/branches'])], children: [] },
      { path: 'clinic', canActivate: [clinic], canDeactivate: [mayLeave], loadComponent: () => import('./clinic.page') },
      { path: 'branches', pathMatch: 'full', canActivate: [settings], loadComponent: () => import('./branches.page') },
      { path: 'branches/:id', canActivate: [settings], canDeactivate: [mayLeave], loadComponent: () => import('./branch.page') },
      { path: 'staff', pathMatch: 'full', canActivate: [staff], loadComponent: () => import('./staff.page') },
      { path: 'staff/new', canActivate: [staff], canDeactivate: [mayLeave], loadComponent: () => import('./person.page') },
      { path: 'staff/:id', canActivate: [staff], canDeactivate: [mayLeave], loadComponent: () => import('./person.page') },
      { path: 'services', canActivate: [clinic], canDeactivate: [mayLeave], loadComponent: () => import('./services.page') },
      { path: 'schedules', canActivate: [settings], canDeactivate: [mayLeave], loadComponent: () => import('./schedules.page') },
      { path: 'booking', canActivate: [allowed((s) => s.managesClinic() && s.has('appointments'))], canDeactivate: [mayLeave], loadComponent: () => import('./booking.page') },
      { path: 'billing', canActivate: [clinic], loadComponent: () => import('./billing.page') },
    ],
  },
];
export default routes;
