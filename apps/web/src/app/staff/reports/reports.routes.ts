import { inject, provideEnvironmentInitializer } from '@angular/core';
import { Router, type Routes } from '@angular/router';
import { I18n } from '@rivecore/web-core';
import billing from '../billing/en.json';
import { allowed, ClinicStore } from '../clinic.store';
import inventory from '../inventory/en.json';
import team from '../team/en.json';
import en from './en.json';

const finance = allowed((s) => s.finance());
const first = (s: ClinicStore) => (s.finance() ? '/reports/revenue' : s.countsRx() ? '/reports/prescriptions' : s.countsVisits() ? '/reports/appointments' : s.countsPatients() ? '/reports/patients' : s.leads() ? '/reports/attendance' : '/reports/stock');

const routes: Routes = [
  {
    path: '',
    providers: [provideEnvironmentInitializer(() => { const i18n = inject(I18n); [billing, inventory, team, en].forEach((t) => i18n.add(t)); })],
    loadComponent: () => import('./reports.page'),
    children: [
      { path: '', pathMatch: 'full', canActivate: [() => inject(Router).createUrlTree([first(inject(ClinicStore))])], children: [] },
      { path: 'revenue', canActivate: [finance], loadComponent: () => import('./revenue.page') },
      { path: 'outstanding', canActivate: [finance], loadComponent: () => import('./outstanding.page') },
      { path: 'profit', canActivate: [finance], loadComponent: () => import('./profit.page') },
      { path: 'appointments', canActivate: [allowed((s) => s.countsVisits())], loadComponent: () => import('./appointments.page') },
      { path: 'patients', canActivate: [allowed((s) => s.countsPatients())], loadComponent: () => import('./patients.page') },
      { path: 'attendance', canActivate: [allowed((s) => s.leads())], loadComponent: () => import('./attendance.page') },
      { path: 'branches', canActivate: [allowed((s) => s.compares())], loadComponent: () => import('./branches.page') },
      { path: 'trends', canActivate: [allowed((s) => s.compares())], loadComponent: () => import('./trends.page') },
      { path: 'prescriptions', canActivate: [allowed((s) => s.countsRx())], loadComponent: () => import('./prescriptions.page') },
      ...(['stock', 'expiry', 'movement', 'purchases'] as const).map((kind) => ({ path: kind, data: { kind }, canActivate: [allowed((s) => s.countsStock())], loadComponent: () => import('./stock.page') })),
      ...(['pharmacy', 'controlled'] as const).map((kind) => ({ path: kind, data: { kind }, canActivate: [allowed((s) => s.countsStock() && s.has('pharmacy') && (kind === 'pharmacy' || s.can('rx.view')))], loadComponent: () => import('./stock.page') })),
    ],
  },
];
export default routes;
