import { ChangeDetectionStrategy, Component, inject, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { Recall } from '@rivecore/contracts';
import { Alert, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, serverPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchStore } from '../branch.store';
import { injectSaved } from '../forms';
import { SchedulingApi } from '../scheduling-api';

/** Who should come again, and when: check-ups, cleanings, follow-ups (AP-10). Planned on the patient's record. */
@Component({
  selector: 'rc-recalls-page',
  imports: [Alert, DayPipe, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, Pager, ReactiveFormsModule, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.recalls.title' | t }}</h1>
      <select class="rc-input" [attr.aria-label]="'staff.recalls.until' | t" (change)="days.set(+$any($event.target).value)">
        <option value="0">{{ 'staff.recalls.now' | t }}</option><option value="30" selected>{{ 'staff.recalls.month' | t }}</option><option value="90">{{ 'staff.recalls.quarter' | t }}</option><option value="366">{{ 'staff.recalls.year' | t }}</option></select></div>
    @if (branch.id()) {<rc-load-state [of]="list.data" />}
    @if (list.data.hasValue()) {
      @if (list.rows().length) {
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.recalls.title' | t">
          <table class="rc-table">
            <thead><tr><th scope="col">{{ 'staff.sheet.patient' | t }}</th><th scope="col">{{ 'staff.field.phone' | t }}</th><th scope="col">{{ 'staff.recalls.reason' | t }}</th><th scope="col">{{ 'staff.recalls.due' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
            <tbody>
              @for (r of list.rows(); track r.id) {
                <tr>
                  <th scope="row">{{ r.patient.fullName }}<br /><span class="rc-muted">{{ r.patient.mrn }}</span></th>
                  <td>@if (r.patient.phone) {<a [href]="'tel:' + r.patient.phone">{{ r.patient.phone }}</a>}</td>
                  <td>{{ r.reason }}@if (r.practitioner) {<br /><span class="rc-muted">{{ r.practitioner }}</span>}</td>
                  <td class="rc-date">{{ r.dueOn | day }}@if (r.overdue) {&ngsp;<span class="rc-badge rc-badge-warning">{{ 'staff.recalls.overdue' | t }}</span>}@if (r.status === 'contacted') {&ngsp;<span class="rc-badge">{{ 'staff.recalls.contacted' | t }}</span>}
                    @if (r.emailedOn) {<br /><span class="rc-muted">{{ 'staff.recalls.emailed' | t: { day: r.emailedOn | day } }}</span>}@if (r.nextVisit) {<br /><span class="rc-badge rc-badge-info"><rc-icon name="calendar" />{{ 'staff.recalls.booked' | t: { day: r.nextVisit | day } }}</span>}</td>
                  <td><div class="rc-row"><a class="rc-btn" routerLink="/appointments/new" [queryParams]="{ recall: r.id }" [state]="{ patient: { id: r.patient.id, mrn: r.patient.mrn, fullName: r.patient.fullName } }" [attr.aria-label]="('staff.calendar.book' | t) + ': ' + r.patient.fullName">{{ 'staff.calendar.book' | t }}</a>
                    @if (!r.patient.restricted) {<button type="button" class="rc-btn rc-btn-quiet" [attr.aria-label]="'staff.editLabel' | t: { name: r.patient.fullName }" (click)="edit(r)">{{ 'staff.edit' | t }}</button>}</div></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <rc-pager [of]="list" />
      } @else {<rc-empty-state icon="check" [heading]="'staff.recalls.noneTitle' | t" [text]="'staff.recalls.none' | t" />}
    }
    <rc-dialog #dialog [heading]="editing()?.patient?.fullName ?? ''">
      <form id="recall-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'staff.recalls.reason' | t" [error]="state.error('reason')" [required]="true"><input rcInput formControlName="reason" maxlength="200" autocomplete="off" /></rc-field>
        <rc-field [label]="'staff.recalls.due' | t" [error]="state.error('dueOn')" [required]="true"><input rcInput type="date" formControlName="dueOn" /></rc-field>
        <rc-field [label]="'staff.field.status' | t"><select rcInput formControlName="status"><option value="due">{{ 'staff.recalls.toContact' | t }}</option><option value="contacted">{{ 'staff.recalls.contacted' | t }}</option><option value="dismissed">{{ 'staff.recalls.dismissed' | t }}</option></select></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="recall-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `.rc-page-head { margin: 0; } .rc-page-head select { inline-size: auto; }`,
})
export default class RecallsPage {
  private readonly api = inject(SchedulingApi);
  private readonly notices = injectSaved();
  protected readonly branch = inject(BranchStore);
  protected readonly days = signal(30);
  protected readonly list = serverPages({ params: () => { const id = this.branch.id(); return id ? { id, days: this.days() } : undefined; }, load: (p, at) => this.api.recalls(p.id, p.days, at.offset) });
  private readonly dialog = viewChild.required(Dialog);
  protected readonly editing = signal<Recall | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({ reason: ['', Validators.required], dueOn: ['', Validators.required], status: ['due' as 'due' | 'contacted' | 'dismissed'] });
  protected readonly state = new FormState(this.form);

  protected edit(r: Recall): void {
    this.editing.set(r);
    this.form.reset({ reason: r.reason ?? '', dueOn: r.dueOn, status: r.status });
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const r = this.editing();
    if (!r || !(await this.state.submit(() => this.api.saveRecall(r.id, { version: r.version, ...this.form.getRawValue() })))) return;
    this.dialog().close();
    this.notices.saved();
    this.list.data.reload();
  }
}
