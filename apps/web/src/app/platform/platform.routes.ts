import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { type NavItem, NotFoundPage, Shell } from '@rivecore/ui';
import { I18n } from '@rivecore/web-core';
import en from './en.json';

const nav: NavItem[] = [{ label: 'platform.nav.overview', link: '/platform', icon: 'building' }];

const routes: Routes = [
  {
    path: '',
    component: Shell,
    providers: [provideEnvironmentInitializer(() => inject(I18n).add(en))],
    data: { area: 'platform.area', nav },
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./overview.page') },
      { path: '**', component: NotFoundPage },
    ],
  },
];
export default routes;
