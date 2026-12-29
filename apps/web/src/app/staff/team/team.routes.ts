import { inject, provideEnvironmentInitializer } from '@angular/core';
import { Router, type Routes } from '@angular/router';
import { I18n, mayLeave } from '@rivecore/web-core';
import { allowed, ClinicStore } from '../clinic.store';
import en from './en.json';

const manages = allowed((s) => s.leads());

const routes: Routes = [
  {
    path: '',
    providers: [provideEnvironmentInitializer(() => inject(I18n).add(en))],
    loadComponent: () => import('./team.page'),
    children: [
      { path: '', pathMatch: 'full', canActivate: [() => inject(Router).createUrlTree([inject(ClinicStore).leads() ? '/team/today' : '/team/salaries'])], children: [] },
      { path: 'today', canActivate: [manages], loadComponent: () => import('./day.page') },
      { path: 'month', canActivate: [manages], loadComponent: () => import('./month.page') },
      { path: 'leave', canActivate: [manages], loadComponent: () => import('./leave.page') },
      { path: 'holidays', canActivate: [manages], loadComponent: () => import('./holidays.page') },
      { path: 'people', canActivate: [manages], loadComponent: () => import('./people.page') },
      { path: 'people/:id', canActivate: [manages], loadComponent: () => import('./person.page') },
      { path: 'salaries', canActivate: [allowed((s) => s.paysPeople())], loadComponent: () => import('./salaries.page') },
      { path: 'payslip/:id', canActivate: [allowed((s) => s.paysPeople())], loadComponent: () => import('./payslip.page') },
      { path: 'rules', canActivate: [allowed((s) => s.leads() && s.managesClinic())], canDeactivate: [mayLeave], loadComponent: () => import('./rules.page') },
    ],
  },
];
export default routes;
