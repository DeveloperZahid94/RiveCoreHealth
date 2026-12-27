import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { CanDeactivateFn, Routes } from '@angular/router';
import { I18n, UpdateService } from '@rivecore/web-core';
import { allowed } from '../clinic.store';
import clinical from '../clinical/en.json';
import patients from '../patients/en.json';
import dental from '../dental/en.json';
import en from './en.json';
import type WorkspacePage from './workspace.page';

const reads = allowed((s) => s.can('emr.view'));
/** Saves on the way out; asks only when that did not work. */
const savedFirst: CanDeactivateFn<WorkspacePage> = async (page) => {
  const update = inject(UpdateService);
  return (await page.leave()) || update.mayLeave();
};

const routes: Routes = [
  {
    path: '',
    providers: [provideEnvironmentInitializer(() => { const i18n = inject(I18n); [patients, clinical, dental, en].forEach((t) => i18n.add(t)); })],
    children: [
      { path: 'signature', canActivate: [allowed((s) => s.can('emr.sign'))], loadComponent: () => import('./signature.page') },
      { path: 'prescription/:id', canActivate: [allowed((s) => s.can('rx.view'))], loadComponent: () => import('./prescription.page') },
      { path: ':id', pathMatch: 'full', canActivate: [reads], canDeactivate: [savedFirst], loadComponent: () => import('./workspace.page') },
      { path: ':id/print', canActivate: [reads], loadComponent: () => import('./print.page') },
      { path: ':id/letters/:letter', canActivate: [reads], loadComponent: () => import('./print.page') },
    ],
  },
];
export default routes;
