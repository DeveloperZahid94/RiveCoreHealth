import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { I18n, mayLeave } from '@rivecore/web-core';
import { allowed } from '../clinic.store';
import patients from '../patients/en.json';
import en from './en.json';

const creates = allowed((s) => s.can('billing.create'));

const routes: Routes = [
  {
    path: '',
    providers: [provideEnvironmentInitializer(() => { const i18n = inject(I18n); [patients, en].forEach((t) => i18n.add(t)); })],
    children: [
      {
        path: '',
        loadComponent: () => import('./billing.page'),
        children: [
          { path: '', pathMatch: 'full', canActivate: [allowed((s) => s.bills())], loadComponent: () => import('./work.page') },
          { path: 'invoices', canActivate: [allowed((s) => s.bills())], loadComponent: () => import('./invoices.page') },
          { path: 'collections', canActivate: [allowed((s) => s.can('billing.collect') || s.can('report.finance'))], loadComponent: () => import('./collections.page') },
          { path: 'expenses', canActivate: [allowed((s) => s.can('expense.manage'))], loadComponent: () => import('./expenses.page') },
        ],
      },
      { path: 'new', canActivate: [creates], loadComponent: () => import('./new-invoice.page') },
      { path: 'receipt/:id', canActivate: [allowed((s) => s.bills())], loadComponent: () => import('./receipt.page') },
      { path: ':id', pathMatch: 'full', canActivate: [allowed((s) => s.bills())], canDeactivate: [mayLeave], loadComponent: () => import('./invoice.page') },
      { path: ':id/print', canActivate: [allowed((s) => s.bills())], loadComponent: () => import('./invoice-print.page') },
    ],
  },
];
export default routes;
