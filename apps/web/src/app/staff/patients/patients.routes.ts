import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { I18n, mayLeave } from '@rivecore/web-core';
import billing from '../billing/en.json';
import { allowed } from '../clinic.store';
import clinical from '../clinical/en.json';
import dental from '../dental/en.json';
import visits from '../visits/en.json';
import en from './en.json';
import { PatientStore } from './patient.store';

const charts = allowed((s) => s.charts());
const teeth = [provideEnvironmentInitializer(() => inject(I18n).add(dental))];
const routes: Routes = [
  {
    path: '',
    providers: [provideEnvironmentInitializer(() => { const i18n = inject(I18n); i18n.add(en); i18n.add(clinical); })],
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./patients.page') },
      { path: 'new', canActivate: [allowed((s) => s.can('patient.manage'))], canDeactivate: [mayLeave], loadComponent: () => import('./new-patient.page') },
      { path: ':id/plans/:plan/print', canActivate: [charts], providers: [...teeth, provideEnvironmentInitializer(() => inject(I18n).add(visits))], loadComponent: () => import('../dental/plan-print.page') },
      {
        path: ':id',
        providers: [PatientStore],
        loadComponent: () => import('./patient.page'),
        children: [
          { path: '', pathMatch: 'full', loadComponent: () => import('./overview.page') },
          { path: 'appointments', canActivate: [allowed((s) => s.schedules())], loadComponent: () => import('./appointments.page') },
          { path: 'visits', canActivate: [allowed((s) => s.reads())], loadComponent: () => import('./visits.page') },
          { path: 'dental', pathMatch: 'full', canActivate: [charts], providers: teeth, loadComponent: () => import('../dental/patient-dental.page') },
          { path: 'dental/plan/:plan', canActivate: [charts], canDeactivate: [mayLeave], providers: teeth, loadComponent: () => import('../dental/plan-editor.page') },
          { path: 'billing', canActivate: [allowed((s) => s.bills())], providers: [provideEnvironmentInitializer(() => inject(I18n).add(billing))], loadComponent: () => import('../billing/patient-billing.page') },
          { path: 'documents', loadComponent: () => import('./documents.page') },
          { path: 'details', canDeactivate: [mayLeave], loadComponent: () => import('./details.page') },
        ],
      },
    ],
  },
];
export default routes;
