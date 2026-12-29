import { inject, provideEnvironmentInitializer } from '@angular/core';
import { type CanActivateFn, Router, type Routes } from '@angular/router';
import { type NavItem, NotFoundPage, Shell } from '@rivecore/ui';
import { accountPage, authPages, provideAreaAuth } from '@rivecore/web-auth';
import { I18n, mayLeave, PlatformAuth, signedIn } from '@rivecore/web-core';
import en from './en.json';
import { meLoaded, PlatformApi } from './platform-api';

const nav: NavItem[] = [
  { label: 'platform.nav.overview', link: '/platform', icon: 'home', thumb: true, exact: true },
  { label: 'platform.nav.clinics', link: '/platform/clinics', icon: 'building', group: 'platform.nav.group.customers', thumb: true },
  { label: 'platform.support.title', link: '/platform/support', icon: 'help', group: 'platform.nav.group.customers' },
  { label: 'platform.nav.plans', link: '/platform/plans', icon: 'layers', group: 'platform.nav.group.offer', thumb: true },
  { label: 'platform.nav.catalogue', link: '/platform/catalogue', icon: 'pill', group: 'platform.nav.group.offer' },
  { label: 'platform.sites.title', link: '/platform/templates', icon: 'globe', group: 'platform.nav.group.offer' },
  { label: 'platform.news.title', link: '/platform/news', icon: 'file', group: 'platform.nav.group.offer' },
  { label: 'platform.nav.admins', link: '/platform/admins', icon: 'users', group: 'platform.nav.group.system' },
  { label: 'platform.nav.audit', link: '/platform/audit', icon: 'list', group: 'platform.nav.group.system' },
  { label: 'platform.ops.title', link: '/platform/operations', icon: 'settings', group: 'platform.nav.group.system', thumb: true },
];
const superAdmin: CanActivateFn = () => inject(PlatformApi).isSuperAdmin() || inject(Router).createUrlTree(['/platform']);

const routes: Routes = [
  {
    path: '',
    providers: [provideAreaAuth(PlatformAuth), provideEnvironmentInitializer(() => inject(I18n).add(en))],
    children: [
      ...authPages,
      {
        path: '',
        canActivate: [signedIn],
        children: [
          {
            path: '',
            component: Shell,
            canActivate: [meLoaded],
            data: { area: 'platform.area' },
            // Hidden, not disabled, for roles that cannot use it (docs 7.2).
            resolve: { nav: () => nav.filter((n) => n.link !== '/platform/admins' || inject(PlatformApi).isSuperAdmin()) },
            children: [
              { path: '', pathMatch: 'full', loadComponent: () => import('./overview.page') },
              { path: 'clinics', pathMatch: 'full', loadComponent: () => import('./clinics.page') },
              { path: 'clinics/new', canActivate: [superAdmin], loadComponent: () => import('./onboard.page') },
              { path: 'clinics/usage', loadComponent: () => import('./usage.page') },
              { path: 'clinics/:id', loadComponent: () => import('./clinic.page') },
              { path: 'clinics/:id/website', canDeactivate: [mayLeave], loadComponent: () => import('./website.page') },
              { path: 'plans', loadComponent: () => import('./plans.page') },
              { path: 'support', loadComponent: () => import('./support.page') },
              { path: 'news', loadComponent: () => import('./news.page') },
              { path: 'catalogue', pathMatch: 'full', loadComponent: () => import('./categories.page') },
              { path: 'catalogue/medicines', loadComponent: () => import('./medicines.page') },
              { path: 'templates', loadComponent: () => import('./templates.page') },
              { path: 'operations', loadComponent: () => import('./operations.page') },
              { path: 'admins', canActivate: [superAdmin], loadComponent: () => import('./admins.page') },
              { path: 'audit', loadComponent: () => import('./audit.page') },
              accountPage,
            ],
          },
        ],
      },
      { path: '**', component: NotFoundPage },
    ],
  },
];
export default routes;
