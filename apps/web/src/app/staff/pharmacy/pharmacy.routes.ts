import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { I18n, mayLeave } from '@rivecore/web-core';
import { allowed } from '../clinic.store';
import clinical from '../clinical/en.json';
import inventory from '../inventory/en.json';
import patients from '../patients/en.json';
import en from './en.json';

const routes: Routes = [
  {
    path: '',
    providers: [provideEnvironmentInitializer(() => { const i18n = inject(I18n); [patients, clinical, inventory, en].forEach((t) => i18n.add(t)); })],
    children: [
      {
        path: '',
        loadComponent: () => import('./pharmacy.page'),
        children: [
          { path: '', pathMatch: 'full', loadComponent: () => import('./queue.page') },
          { path: 'sale', canActivate: [allowed((s) => !s.readOnly())], canDeactivate: [mayLeave], loadComponent: () => import('./sale.page') },
          { path: 'given', loadComponent: () => import('./given.page') },
        ],
      },
      { path: 'dispense/:id', canDeactivate: [mayLeave], loadComponent: () => import('./dispense.page') },
      { path: 'given/:id', pathMatch: 'full', loadComponent: () => import('./dispensation.page') },
      { path: 'given/:id/labels', loadComponent: () => import('./labels.page') },
    ],
  },
];
export default routes;
