import { inject, provideEnvironmentInitializer } from '@angular/core';
import { Router, type Routes } from '@angular/router';
import { I18n, mayLeave } from '@rivecore/web-core';
import { allowed, ClinicStore } from '../clinic.store';
import en from './en.json';

const stocks = allowed((s) => s.stocks()), moves = allowed((s) => s.movesStock());

const routes: Routes = [
  {
    path: '',
    providers: [provideEnvironmentInitializer(() => inject(I18n).add(en))],
    children: [
      {
        path: '',
        loadComponent: () => import('./inventory.page'),
        children: [
          { path: '', pathMatch: 'full', canActivate: [() => inject(Router).createUrlTree([inject(ClinicStore).stocks() ? '/inventory/stock' : '/inventory/items'])], children: [] },
          { path: 'stock', canActivate: [stocks], loadComponent: () => import('./stock.page') },
          { path: 'orders', canActivate: [stocks], loadComponent: () => import('./orders.page') },
          { path: 'documents', canActivate: [stocks], loadComponent: () => import('./documents.page') },
          { path: 'suppliers', canActivate: [stocks], loadComponent: () => import('./suppliers.page') },
          { path: 'items', loadComponent: () => import('./items.page') },
        ],
      },
      { path: 'receive', canActivate: [moves], canDeactivate: [mayLeave], loadComponent: () => import('./receive.page') },
      { path: 'change', canActivate: [moves], canDeactivate: [mayLeave], loadComponent: () => import('./change.page') },
      { path: 'stock/:id', canActivate: [stocks], loadComponent: () => import('./item.page') },
      { path: 'documents/:id', canActivate: [stocks], loadComponent: () => import('./document.page') },
      { path: 'orders/new', canActivate: [moves], canDeactivate: [mayLeave], loadComponent: () => import('./order-form.page') },
      { path: 'orders/:id/edit', canActivate: [moves], canDeactivate: [mayLeave], loadComponent: () => import('./order-form.page') },
      { path: 'orders/:id', pathMatch: 'full', canActivate: [stocks], loadComponent: () => import('./order.page') },
    ],
  },
];
export default routes;
