import { computed, inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { type NavItem, NotFoundPage, Shell } from '@rivecore/ui';
import { accountPage, authPages, provideAreaAuth } from '@rivecore/web-auth';
import { I18n, mayLeave, signedIn, StaffAuth, websiteFirst } from '@rivecore/web-core';
import { AttendanceStore } from './attendance/attendance.store';
import { ClinicNotices } from './clinic-notices';
import { allowed, ClinicStore, clinicLoaded } from './clinic.store';
import en from './en.json';
import { QuickBar } from './quick-bar';

const managesSomething = (s: ClinicStore) => s.can('settings.manage') || s.can('staff.manage');
/** Items appear only if the role and plan allow them (docs 7.4). */
function navigation() {
  const store = inject(ClinicStore), attendance = inject(AttendanceStore);
  return computed((): NavItem[] => [
    { label: 'staff.nav.today', link: '/', icon: 'home', thumb: true, exact: true },
    ...(store.schedules() ? [{ label: 'staff.nav.appointments', link: '/appointments', icon: 'calendar', group: 'staff.nav.group.day', thumb: true } as const] : []),
    ...(store.can('patient.view') ? [{ label: 'staff.nav.patients', link: '/patients', icon: 'users', group: 'staff.nav.group.day', thumb: true } as const] : []),
    ...(store.bills() ? [{ label: 'staff.nav.billing', link: '/billing', icon: 'money', group: 'staff.nav.group.business', thumb: true } as const] : []),
    ...(store.dispenses() ? [{ label: 'staff.nav.pharmacy', link: '/pharmacy', icon: 'pill', group: 'staff.nav.group.business', thumb: true } as const] : []),
    ...(store.items() ? [{ label: store.stocks() ? 'staff.nav.stock' : 'staff.nav.medicines', link: '/inventory', icon: 'box', group: 'staff.nav.group.business', thumb: true } as const] : []),
    ...(store.spends() ? [{ label: 'staff.nav.expenses', link: '/expenses', icon: 'wallet', group: 'staff.nav.group.business' } as const] : []),
    ...(store.reports() ? [{ label: 'staff.nav.reports', link: '/reports', icon: 'chart', group: 'staff.nav.group.business' } as const] : []),
    ...(attendance.now() || (store.has('payroll') && !store.isOwner()) ? [{ label: 'staff.nav.my', link: '/my', icon: 'clock', group: 'staff.nav.group.team' } as const] : []),
    ...(store.leads() || store.paysPeople() ? [{ label: 'staff.nav.team', link: '/team', icon: 'badge', group: 'staff.nav.group.team' } as const] : []),
    ...(managesSomething(store) ? [{ label: 'staff.nav.settings', link: '/settings', icon: 'settings', group: 'staff.nav.group.manage' } as const] : []),
    { label: 'staff.tickets.title', link: '/tickets', icon: 'mail', group: 'staff.nav.group.manage' },
    { label: 'staff.nav.help', link: '/help', icon: 'help', group: 'staff.nav.group.manage' },
  ]);
}

const routes: Routes = [
  {
    path: '',
    providers: [provideAreaAuth(StaffAuth), provideEnvironmentInitializer(() => inject(I18n).add(en))],
    children: [
      ...authPages,
      { path: 'visit', loadComponent: () => import('./visit.page') },
      { path: 'stop-emails', loadComponent: () => import('./stop-emails.page') },
      { path: 'support', loadComponent: () => import('./support-entry.page') },
      { path: 'screen', loadComponent: () => import('./screen.page') },
      { path: 'suspended', canActivate: [signedIn], loadComponent: () => import('./suspended.page') },
      {
        path: '',
        canActivate: [websiteFirst, signedIn],
        children: [
          {
            path: '',
            component: Shell,
            canActivate: [clinicLoaded],
            // Signals, so the frame follows a new name or role.
            data: { tools: QuickBar, notices: ClinicNotices },
            resolve: { area: () => inject(ClinicStore).name, nav: navigation, site: () => inject(ClinicStore).website },
            children: [
              { path: '', pathMatch: 'full', loadComponent: () => import('./today.page') },
              { path: 'patients', canActivate: [allowed((s) => s.can('patient.view'))], loadChildren: () => import('./patients/patients.routes') },
              { path: 'appointments', canActivate: [allowed((s) => s.schedules())], loadChildren: () => import('./appointments/appointments.routes') },
              { path: 'visits', canActivate: [allowed((s) => s.has('emr'))], loadChildren: () => import('./visits/visits.routes') },
              { path: 'billing', canActivate: [allowed((s) => s.bills() || s.sells())], loadChildren: () => import('./billing/billing.routes') },
              { path: 'expenses', canActivate: [allowed((s) => s.spends())], loadChildren: () => import('./expenses/expenses.routes') },
              { path: 'my', canActivate: [allowed((s) => s.has('attendance'))], loadChildren: () => import('./team/my.routes') },
              { path: 'team', canActivate: [allowed((s) => s.leads() || s.paysPeople())], loadChildren: () => import('./team/team.routes') },
              { path: 'inventory', canActivate: [allowed((s) => s.items())], loadChildren: () => import('./inventory/inventory.routes') },
              { path: 'pharmacy', canActivate: [allowed((s) => s.dispenses())], loadChildren: () => import('./pharmacy/pharmacy.routes') },
              { path: 'reports', canActivate: [allowed((s) => s.reports())], loadChildren: () => import('./reports/reports.routes') },
              { path: 'settings', canActivate: [allowed(managesSomething)], loadChildren: () => import('./settings/settings.routes') },
              { path: 'tickets', pathMatch: 'full', loadComponent: () => import('./tickets/tickets.page') },
              { path: 'tickets/:id', canDeactivate: [mayLeave], loadComponent: () => import('./tickets/ticket.page') },
              { path: 'help', loadComponent: () => import('./help/help.page') },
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
