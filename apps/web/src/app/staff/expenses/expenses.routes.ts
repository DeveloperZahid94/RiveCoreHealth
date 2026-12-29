import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { I18n } from '@rivecore/web-core';
import en from './en.json';

const routes: Routes = [
  {
    path: '',
    providers: [provideEnvironmentInitializer(() => inject(I18n).add(en))],
    loadComponent: () => import('./expenses.page'),
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./list.page') },
      { path: 'repeating', loadComponent: () => import('./repeats.page') },
      { path: 'lists', loadComponent: () => import('./lists.page') },
      { path: 'report', loadComponent: () => import('./report.page') },
    ],
  },
];
export default routes;
