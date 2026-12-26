import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { NotFoundPage } from '@rivecore/ui';
import { I18n } from '@rivecore/web-core';
import en from './en.json';

const routes: Routes = [
  {
    path: '',
    providers: [provideEnvironmentInitializer(() => inject(I18n).add(en))],
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./home.page') },
      { path: '**', component: NotFoundPage },
    ],
  },
];
export default routes;
