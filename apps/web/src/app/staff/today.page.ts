import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Alert, EmptyState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { BillingTodayView } from './billing-today';
import { ClinicStore } from './clinic.store';
import { DashboardView } from './dashboard';
import { MyWorkView } from './my-work';
import { OnlineNote } from './online-note';
import { SetupChecklist } from './setup-checklist';
import { StockTodayView } from './stock-today';
import { SupportNote } from './support-note';

@Component({
  selector: 'rc-today-page',
  imports: [Alert, BillingTodayView, DashboardView, DatePipe, EmptyState, MyWorkView, OnlineNote, RouterLink, SetupChecklist, StockTodayView, SupportNote, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (store.clinic(); as clinic) {
      <h1 class="rc-page-title">{{ 'staff.today.title' | t }}</h1>
      @if (clinic.status === 'read_only') {
        <rc-alert kind="warning">{{ 'staff.status.readOnly' | t }}@if (clinic.nextStep; as n) { {{ 'staff.next.suspended' | t: { date: (n.at | date: 'd MMM y') ?? '' } }}}</rc-alert>
      } @else if (clinic.user.permissions.includes('settings.manage')) {
        @if (clinic.status === 'past_due') {<rc-alert kind="warning">{{ 'staff.status.pastDue' | t }}@if (clinic.nextStep; as n) { {{ 'staff.next.readOnly' | t: { date: (n.at | date: 'd MMM y') ?? '' } }}}</rc-alert>}
        @if (clinic.status === 'trial' && clinic.trialEndsAt) {<rc-alert kind="info">{{ 'staff.status.trial' | t: { date: (clinic.trialEndsAt | date: 'd MMM y') ?? '' } }}</rc-alert>}
      }
      @if (store.isOwner()) {<rc-support-note />}
      @if (store.online()) {<rc-online-note />}
      @if (store.treats()) {<rc-my-work />}
      @if (store.managesClinic() && !clinic.setupDone) {
        <rc-setup-checklist />
      } @else if (store.schedules()) {
        <rc-dashboard />
      } @else if (!store.treats() && !store.bills() && !store.stocks()) {
        <rc-empty-state icon="info" [heading]="'staff.today.welcome' | t: { name: clinic.user.fullName }" [text]="'staff.today.welcomeText' | t" />
      }
      @if (store.bills() && (clinic.setupDone || !store.managesClinic())) {<rc-billing-today />}
      @if (store.stocks() && (clinic.setupDone || !store.managesClinic())) {<rc-stock-today />}
      @if (store.treats() && store.can('emr.sign')) {<p><a routerLink="/visits/signature">{{ 'staff.nav.signature' | t }}</a></p>}
    }
  `,
})
export default class TodayPage {
  protected readonly store = inject(ClinicStore);
}
