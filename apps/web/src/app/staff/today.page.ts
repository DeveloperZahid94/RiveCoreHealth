import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { localDay } from '@rivecore/domain';
import { Alert, EmptyState, TabPage, TabPages } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from './appointment-text';
import { BillingTodayView } from './billing-today';
import { BranchPicker } from './branch-picker';
import { BranchStore } from './branch.store';
import { ClinicStore } from './clinic.store';
import { DashboardView } from './dashboard';
import { MyWorkView } from './my-work';
import { SetupChecklist } from './setup-checklist';
import { StockTodayView } from './stock-today';
import { SupportNote } from './support-note';
import { TodoList } from './todo-list';

@Component({
  selector: 'rc-today-page',
  imports: [Alert, BillingTodayView, BranchPicker, DashboardView, DatePipe, DayPipe, EmptyState, MyWorkView, RouterLink, SetupChecklist, StockTodayView, SupportNote, TabPage, TabPages, TodoList, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (store.clinic(); as clinic) {
      <div class="rc-page-head">
        <div><h1 class="rc-page-title">{{ 'staff.today.title' | t }}</h1><p class="rc-muted">{{ day() | day: 'long' }}</p></div>
        @if (store.treats() || store.schedules() || store.bills() || store.stocks()) {<rc-branch-picker />}
      </div>
      @if (clinic.status === 'read_only') {
        <rc-alert kind="warning">{{ 'staff.status.readOnly' | t }}@if (clinic.nextStep; as n) { {{ 'staff.next.suspended' | t: { date: (n.at | date: 'd MMM y') ?? '' } }}}</rc-alert>
      } @else if (clinic.user.permissions.includes('settings.manage')) {
        @if (clinic.status === 'past_due') {<rc-alert kind="warning">{{ 'staff.status.pastDue' | t }}@if (clinic.nextStep; as n) { {{ 'staff.next.readOnly' | t: { date: (n.at | date: 'd MMM y') ?? '' } }}}</rc-alert>}
        @if (clinic.status === 'trial' && clinic.trialEndsAt) {<rc-alert kind="info">{{ 'staff.status.trial' | t: { date: (clinic.trialEndsAt | date: 'd MMM y') ?? '' } }}</rc-alert>}
      }
      @if (store.isOwner()) {<rc-support-note />}
      @if (store.treats()) {<rc-my-work />}
      @if (store.managesClinic() && !clinic.setupDone) {
        <rc-setup-checklist />
        @if (store.online()) {<rc-todo-list />}
      } @else if (store.schedules() || store.bills() || store.stocks()) {
        <!-- One part at a time: who is at the desk does not read past the money, and the other way round. -->
        <rc-tabs [label]="'staff.today.parts' | t">
          @if (store.schedules()) {<rc-tab-page key="day" [label]="'staff.today.partDay' | t"><rc-dashboard /></rc-tab-page>}
          @if (store.dispenses()) {<rc-tab-page key="stock" [label]="'staff.today.partPharmacy' | t"><rc-stock-today /></rc-tab-page>}
          @if (store.bills()) {<rc-tab-page key="money" [label]="'staff.today.partMoney' | t"><rc-billing-today /></rc-tab-page>}
          @if (store.stocks() && !store.dispenses()) {<rc-tab-page key="stock" [label]="'staff.nav.stock' | t"><rc-stock-today /></rc-tab-page>}
        </rc-tabs>
      } @else if (!store.treats()) {
        <rc-empty-state icon="info" [heading]="'staff.today.welcome' | t: { name: clinic.user.fullName }" [text]="'staff.today.welcomeText' | t" />
      }
      @if (store.treats() && store.can('emr.sign')) {<p><a class="rc-btn" routerLink="/visits/signature">{{ 'staff.nav.signature' | t }}</a></p>}
    }
  `,
  styles: `.rc-page-head { margin: 0; }`,
})
export default class TodayPage {
  protected readonly store = inject(ClinicStore);
  private readonly branch = inject(BranchStore);
  /** The day it is at the branch. */
  protected readonly day = computed(() => localDay(new Date(), this.branch.branch()?.timezone ?? 'UTC'));
}
