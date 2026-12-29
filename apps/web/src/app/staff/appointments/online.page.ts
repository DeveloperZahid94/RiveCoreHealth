import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, resource, signal, viewChild } from '@angular/core';
import { FormBuilder, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { AppointmentLine, PortalInbox, PortalLinkAction } from '@rivecore/contracts';
import { Alert, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, Pager } from '@rivecore/ui';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { onLiveChange } from '../live';
import { PortalDeskApi } from '../portal-api';
import { RELATION_LABEL } from '../portal-text';
import { SchedulingApi } from '../scheduling-api';

type NewPerson = PortalInbox['people'][number];

/** What came in from the patient portal and needs a person: requests, and who these patients are (docs 5.4, 5.8). */
@Component({
  selector: 'rc-online-page',
  imports: [Alert, DatePipe, DayPipe, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, Pager, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <h1 class="rc-page-title">{{ 'staff.online.title' | t }}</h1>
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (action.summary()) {<rc-alert [requestId]="action.requestId()">{{ action.summary() }}</rc-alert>}
    @if (data.hasValue()) {
      @let d = data.value();
      @if (!d.requests.length && !d.people.length) {<rc-empty-state icon="check" [heading]="'staff.online.none' | t" [text]="'staff.online.noneText' | t" />}
      @if (d.requests.length) {
        <section class="rc-stack" aria-labelledby="requests"><h2 id="requests">{{ 'staff.online.requests' | t }}</h2>
          <ul>@for (a of requests.rows(); track a.id) {
            <li class="rc-card"><div><strong>{{ a.patient.fullName }}</strong><br />{{ a.day | day }}, {{ a.from }}, {{ a.service }}, {{ a.practitioner }}@if (a.note) {<br />{{ a.note }}}
                @if (a.patient.phone) {<br /><a [href]="'tel:' + a.patient.phone">{{ a.patient.phone }}</a>}</div>
              <div class="rc-row"><button type="button" class="rc-btn rc-btn-primary" [disabled]="action.busy()" [attr.aria-label]="('staff.online.approve' | t) + ': ' + a.patient.fullName" (click)="approve(a)">{{ 'staff.online.approve' | t }}</button>
                <button type="button" class="rc-btn" [disabled]="action.busy()" [attr.aria-label]="('staff.online.decline' | t) + ': ' + a.patient.fullName" (click)="ask(a)">{{ 'staff.online.decline' | t }}</button>
                <a class="rc-btn rc-btn-quiet" routerLink="/appointments" [queryParams]="{ day: a.day, open: a.id }" [attr.aria-label]="('staff.online.calendar' | t) + ': ' + a.patient.fullName">{{ 'staff.online.calendar' | t }}</a></div></li>
          }</ul><rc-pager [of]="requests" /></section>
      }
      @if (d.people.length) {
        <section class="rc-stack" aria-labelledby="new"><h2 id="new">{{ 'staff.online.people' | t }}</h2><p class="rc-muted">{{ 'staff.online.peopleText' | t }}</p>
          <ul>@for (p of people.rows(); track p.id) {
            <li class="rc-card"><div><strong>{{ p.patient.fullName }}</strong>@if (p.patient.birthDate) {, {{ p.patient.birthDate | day }}}<br /><span class="rc-muted">{{ p.patient.mrn }}</span><br />{{ relation[p.relation] | t }}: {{ p.holder }}, {{ p.email }}<br /><span class="rc-muted">{{ 'staff.online.added' | t: { date: (p.addedAt | date: 'd MMM y, HH:mm') ?? '' } }}</span>
                @if (p.needsReview) {
                  <p><span class="rc-badge rc-badge-warning"><rc-icon name="alert" />{{ 'staff.online.similar' | t }}</span></p>
                  <ul class="similar">@for (s of p.similar; track s.id) {<li><a [routerLink]="['/patients', s.id]">{{ s.fullName }}, {{ s.mrn }}</a>@if (s.birthDate) {, {{ s.birthDate | day }}}@if (s.phone) {, {{ s.phone }}}</li>}</ul>
                }</div>
              <div class="rc-row">
                @if (!p.verified) {<button type="button" class="rc-btn rc-btn-primary" [disabled]="action.busy()" [attr.aria-label]="('staff.online.confirm' | t) + ': ' + p.patient.fullName" (click)="start(p, 'confirm')">{{ 'staff.online.confirm' | t }}</button>}
                @if (p.needsReview) {
                  @if (store.can('patient.merge')) {<a class="rc-btn" [routerLink]="['/patients', p.patient.id, 'details']" [attr.aria-label]="('staff.online.merge' | t) + ': ' + p.patient.fullName">{{ 'staff.online.merge' | t }}</a>}
                  <button type="button" class="rc-btn" [disabled]="action.busy()" [attr.aria-label]="('staff.online.different' | t) + ': ' + p.patient.fullName" (click)="link(p, 'reviewed')">{{ 'staff.online.different' | t }}</button>
                }
                <button type="button" class="rc-btn rc-btn-quiet" [disabled]="action.busy()" [attr.aria-label]="('staff.online.end' | t) + ': ' + p.patient.fullName" (click)="start(p, 'end')">{{ 'staff.online.end' | t }}</button></div></li>
          }</ul><rc-pager [of]="people" /></section>
      }
    }
    <rc-dialog #declineDialog [heading]="'staff.online.declineTitle' | t">
      <form id="decline-form" class="rc-stack" [formGroup]="form" (ngSubmit)="decline()" novalidate>
        @if (state.summary()) {<rc-alert>{{ state.summary() }}</rc-alert>}
        <p>{{ 'staff.online.declineText' | t }}</p>
        <rc-field [label]="'staff.visit.reason' | t" [error]="state.error('reason')" [required]="true"><input rcInput formControlName="reason" maxlength="200" autocomplete="off" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="declineDialog.close()">{{ 'staff.back' | t }}</button>
      <button rcDialogActions type="submit" form="decline-form" class="rc-btn rc-btn-danger" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.online.decline' | t }}</button>
    </rc-dialog>
    <rc-dialog #linkDialog [heading]="(doing() === 'confirm' ? 'staff.online.confirmTitle' : 'staff.online.endTitle') | t">
      @if (person(); as p) {<p>{{ (doing() === 'confirm' ? 'staff.online.confirmText' : 'staff.online.endText') | t: { name: p.patient.fullName, email: p.email } }}</p>}
      <button rcDialogActions type="button" class="rc-btn" (click)="linkDialog.close()">{{ 'staff.back' | t }}</button>
      <button rcDialogActions type="button" class="rc-btn" [class.rc-btn-primary]="doing() === 'confirm'" [class.rc-btn-danger]="doing() === 'end'" (click)="linkDialog.close(); link(person()!, doing())">{{ (doing() === 'confirm' ? 'staff.online.confirm' : 'staff.online.end') | t }}</button>
    </rc-dialog>
  `,
  styles: `
    h1 { margin: 0; } h2 { font-size: var(--rc-text-lg); } ul { display: grid; gap: var(--rc-space-3); margin: 0; padding: 0; list-style: none; }
    ul > .rc-card { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--rc-space-3); padding: var(--rc-space-4); overflow-wrap: anywhere; } .similar { gap: var(--rc-space-1); }
  `,
})
export default class OnlinePage {
  protected readonly branch = inject(BranchStore);
  protected readonly store = inject(ClinicStore);
  private readonly api = inject(PortalDeskApi);
  private readonly visits = inject(SchedulingApi);
  private readonly notices = injectSaved();
  protected readonly relation = RELATION_LABEL;
  protected readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.inbox(params) });
  protected readonly requests = listPages(() => (this.data.hasValue() ? this.data.value().requests : []));
  protected readonly people = listPages(() => (this.data.hasValue() ? this.data.value().people : []));
  protected readonly action = new FormState(inject(FormBuilder).group({}));

  constructor() {
    onLiveChange(this.branch.id, ['portal.changed', 'appointment.changed'], () => this.data.reload());
  }
  private async do(work: () => Promise<unknown>): Promise<void> {
    if ((await this.action.submit(work)) !== undefined) this.notices.saved();
    this.data.reload();
  }
  protected approve = (a: AppointmentLine) => this.do(() => this.api.approve(a.id));

  private readonly declineDialog = viewChild.required<Dialog>('declineDialog');
  private readonly declining = signal('');
  protected readonly form = inject(NonNullableFormBuilder).group({ reason: ['', Validators.required] });
  protected readonly state = new FormState(this.form);
  protected ask(a: AppointmentLine): void {
    this.declining.set(a.id);
    this.form.reset();
    this.state.reset();
    this.declineDialog().open();
  }
  protected async decline(): Promise<void> {
    if (!(await this.state.submit(() => this.visits.cancel(this.declining(), this.form.getRawValue().reason, false)))) return;
    this.declineDialog().close();
    this.notices.saved();
    this.data.reload();
  }

  private readonly linkDialog = viewChild.required<Dialog>('linkDialog');
  protected readonly person = signal<NewPerson | null>(null);
  protected readonly doing = signal<PortalLinkAction>('confirm');
  protected start(p: NewPerson, action: PortalLinkAction): void {
    this.person.set(p);
    this.doing.set(action);
    this.linkDialog().open();
  }
  protected link = (p: NewPerson, action: PortalLinkAction) => this.do(() => this.api.link(p.id, action));
}
