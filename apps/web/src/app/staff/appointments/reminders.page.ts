import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Alert, EmptyState, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchStore } from '../branch.store';
import { onLiveChange } from '../live';
import { SchedulingApi } from '../scheduling-api';

/** Whom no email reaches: call them (AP-8). */
@Component({
  selector: 'rc-reminders-page',
  imports: [Alert, DayPipe, EmptyState, LoadState, Pager, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <h1 class="rc-page-title">{{ 'staff.reminders.title' | t }}</h1>
    <p class="rc-muted">{{ 'staff.reminders.text' | t }}</p>
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
    @if (data.hasValue()) {
      @if (data.value().length) {
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.reminders.title' | t">
          <table class="rc-table">
            <thead><tr><th scope="col">{{ 'staff.sheet.patient' | t }}</th><th scope="col">{{ 'staff.field.phone' | t }}</th><th scope="col">{{ 'staff.visit.title' | t }}</th><th scope="col">{{ 'staff.reminders.why' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
            <tbody>
              @for (r of pages.rows(); track r.id) {
                <tr>
                  <th scope="row"><a routerLink="/appointments" [queryParams]="{ day: r.day, open: r.id }">{{ r.patient.fullName }}</a></th>
                  <td>@if (r.patient.phone) {<a [href]="'tel:' + r.patient.phone">{{ r.patient.phone }}</a>}</td>
                  <td class="rc-date">{{ r.day | day }}, {{ r.from }}<br /><span class="rc-muted">{{ r.practitioner }}</span></td>
                  <td>{{ (r.emailFailed ? 'staff.reminders.failed' : 'staff.reminders.noEmail') | t }}@if (r.calls) {<br /><span class="rc-muted">{{ 'staff.reminders.calls' | t: { n: r.calls } }}</span>}</td>
                  <td><div class="rc-row"><button type="button" class="rc-btn" [disabled]="state.busy()" [attr.aria-label]="('staff.reminders.comes' | t) + ': ' + r.patient.fullName" (click)="did(api.confirm(r.id))">{{ 'staff.reminders.comes' | t }}</button>
                    <button type="button" class="rc-btn rc-btn-quiet" [disabled]="state.busy()" [attr.aria-label]="('staff.reminders.noAnswer' | t) + ': ' + r.patient.fullName" (click)="did(api.noAnswer(r.id))">{{ 'staff.reminders.noAnswer' | t }}</button></div></td>
                </tr>
              }
            </tbody>
          </table>
        </div><rc-pager [of]="pages" />
      } @else {<rc-empty-state icon="check" [heading]="'staff.reminders.noneTitle' | t" [text]="'staff.reminders.none' | t" />}
    }
  `,
  styles: `.rc-page-title { margin: 0; }`,
})
export default class RemindersPage {
  protected readonly api = inject(SchedulingApi);
  protected readonly branch = inject(BranchStore);
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.reminders(params) });
  protected readonly pages = listPages(() => (this.data.hasValue() ? this.data.value() : []));
  constructor() {
    onLiveChange(this.branch.id, ['appointment.changed'], () => this.data.reload());
  }
  protected async did(work: Promise<unknown>): Promise<void> {
    await this.state.submit(() => work);
    this.data.reload();
  }
}
