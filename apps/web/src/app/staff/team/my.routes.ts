import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { I18n } from '@rivecore/web-core';
import { allowed } from '../clinic.store';
import en from './en.json';

const routes: Routes = [
  {
    path: '',
    providers: [provideEnvironmentInitializer(() => inject(I18n).add(en))],
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./my.page') },
      { path: 'payslip/:id', canActivate: [allowed((s) => s.has('payroll'))], loadComponent: () => import('./payslip.page') },
    ],
  },
];
export default routes;
