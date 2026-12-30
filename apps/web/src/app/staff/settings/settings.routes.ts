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
      { path: 'templates', canActivate: [allowed((s) => s.managesClinic() && s.has('emr'))], canDeactivate: [mayLeave], loadComponent: () => import('./templates.page') },
      { path: 'clinical', canActivate: [allowed((s) => s.managesClinic() && s.has('emr'))], canDeactivate: [mayLeave], loadComponent: () => import('./clinical.page') },
      { path: 'prescriptions', canActivate: [allowed((s) => s.managesClinic() && s.has('emr'))], canDeactivate: [mayLeave], loadComponent: () => import('./rx-design.page') },
      { path: 'dental', canActivate: [allowed((s) => s.managesClinic() && s.has('dental'))], canDeactivate: [mayLeave], loadComponent: () => import('./dental.page') },
      { path: 'booking', canActivate: [allowed((s) => s.managesClinic() && s.has('appointments'))], canDeactivate: [mayLeave], loadComponent: () => import('./booking.page') },
      { path: 'portal', canActivate: [allowed((s) => s.managesClinic() && s.has('portal'))], canDeactivate: [mayLeave], loadComponent: () => import('./portal.page') },
      { path: 'website', canActivate: [allowed((s) => s.managesClinic() && s.has('portal'))], canDeactivate: [mayLeave], loadComponent: () => import('./website.page') },
      { path: 'poster', canActivate: [allowed((s) => s.managesClinic() && s.has('portal'))], loadComponent: () => import('./poster.page') },
      { path: 'questions', canActivate: [allowed((s) => s.managesClinic() && s.has('portal'))], canDeactivate: [mayLeave], loadComponent: () => import('./questions.page') },
      { path: 'reviews', canActivate: [allowed((s) => s.managesClinic() && s.has('portal'))], loadComponent: () => import('./reviews.page') },
      { path: 'stock', canActivate: [allowed((s) => s.managesClinic() && s.has('inventory'))], canDeactivate: [mayLeave], loadComponent: () => import('./stock.page') },
      { path: 'activity', canActivate: [allowed((s) => s.can('audit.view'))], loadComponent: () => import('../activity/activity.page') },
      { path: 'support', canActivate: [clinic], loadComponent: () => import('./support.page') },
      { path: 'import', canActivate: [clinic], loadComponent: () => import('../imports/imports.page') },
      { path: 'copies', canActivate: [allowed((s) => s.isOwner())], loadComponent: () => import('./copies.page') },
      { path: 'billing', canActivate: [clinic], canDeactivate: [mayLeave], loadComponent: () => import('./billing.page') },
    ],
  },
];
export default routes;
