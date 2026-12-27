import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { I18n, mayLeave } from '@rivecore/web-core';
import { allowed } from '../clinic.store';
import en from './en.json';
import { PatientStore } from './patient.store';

const routes: Routes = [
  {
    path: '',
    providers: [provideEnvironmentInitializer(() => inject(I18n).add(en))],
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./patients.page') },
      { path: 'new', canActivate: [allowed((s) => s.can('patient.manage'))], canDeactivate: [mayLeave], loadComponent: () => import('./new-patient.page') },
      {
        path: ':id',
        providers: [PatientStore],
        loadComponent: () => import('./patient.page'),
        children: [
          { path: '', pathMatch: 'full', loadComponent: () => import('./overview.page') },
          { path: 'appointments', canActivate: [allowed((s) => s.schedules())], loadComponent: () => import('./appointments.page') },
          { path: 'documents', loadComponent: () => import('./documents.page') },
          { path: 'details', canDeactivate: [mayLeave], loadComponent: () => import('./details.page') },
        ],
      },
    ],
  },
];
export default routes;
