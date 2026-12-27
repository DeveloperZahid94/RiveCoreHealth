import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { I18n, mayLeave } from '@rivecore/web-core';
import { allowed } from '../clinic.store';
import clinical from '../clinical/en.json';
import AppointmentsPage from './appointments.page';
import en from './en.json';

const routes: Routes = [
  {
    path: '',
    providers: [provideEnvironmentInitializer(() => { const i18n = inject(I18n); i18n.add(en); i18n.add(clinical); })],
    children: [
      { path: 'new', canDeactivate: [mayLeave], loadComponent: () => import('./book.page') },
      { path: 'walk-in', canDeactivate: [mayLeave], loadComponent: () => import('./walk-in.page') },
      { path: 'day-sheet', loadComponent: () => import('./day-sheet.page') },
      {
        path: '',
        component: AppointmentsPage,
        children: [
          { path: '', pathMatch: 'full', loadComponent: () => import('./calendar.page') },
          { path: 'queue', loadComponent: () => import('./queue.page') },
          { path: 'reminders', loadComponent: () => import('./reminders.page') },
          { path: 'online', canActivate: [allowed((s) => s.online())], loadComponent: () => import('./online.page') },
          { path: 'recalls', loadComponent: () => import('./recalls.page') },
        ],
      },
    ],
  },
];
export default routes;
