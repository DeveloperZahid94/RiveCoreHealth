import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Alert, EmptyState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from './clinic.store';
import { DashboardView } from './dashboard';
import { SetupChecklist } from './setup-checklist';

@Component({
  selector: 'rc-today-page',
  imports: [Alert, DashboardView, DatePipe, EmptyState, SetupChecklist, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (store.clinic(); as clinic) {
      <h1 class="rc-page-title">{{ 'staff.today.title' | t }}</h1>
      @if (clinic.status === 'read_only') {
        <rc-alert kind="warning">{{ 'staff.status.readOnly' | t }}</rc-alert>
      } @else if (clinic.user.permissions.includes('settings.manage')) {
        @if (clinic.status === 'past_due') {<rc-alert kind="warning">{{ 'staff.status.pastDue' | t }}</rc-alert>}
        @if (clinic.status === 'trial' && clinic.trialEndsAt) {<rc-alert kind="info">{{ 'staff.status.trial' | t: { date: (clinic.trialEndsAt | date: 'd MMM y') ?? '' } }}</rc-alert>}
      }
      @if (store.managesClinic() && !clinic.setupDone) {
        <rc-setup-checklist />
      } @else if (store.schedules()) {
        <rc-dashboard />
      } @else {
        <rc-empty-state icon="info" [heading]="'staff.today.welcome' | t: { name: clinic.user.fullName }" [text]="'staff.today.welcomeText' | t" />
      }
    }
  `,
})
export default class TodayPage {
  protected readonly store = inject(ClinicStore);
}
