import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { Ticket } from '@rivecore/contracts';
import { Alert, LoadState } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from './appointment-text';
import { BranchStore } from './branch.store';
import { ClinicalApi } from './clinical-api';
import { onLiveChange } from './live';

/** What waits for the person who sees patients: the queue, notes to sign, people to see again. */
@Component({
  selector: 'rc-my-work',
  imports: [Alert, DayPipe, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
    @if (data.hasValue() && data.value().practitioner) {
      @let d = data.value();
      <div class="lists">
        <section class="rc-card rc-stack" aria-labelledby="m-queue"><h2 id="m-queue">{{ 'staff.work.queue' | t }}</h2>
          <ul>@for (x of d.queue; track x.id) {
            <li><span><strong>{{ x.number }} · {{ x.patient.fullName }}</strong><br /><span class="rc-muted">{{ x.service }}@if (x.measured) { {{ 'staff.work.measured' | t }}}</span>@if (x.note) {<br />{{ 'staff.work.reason' | t: { reason: x.note } }}}</span>
              <button type="button" class="rc-btn" [disabled]="state.busy()" [attr.aria-label]="((x.visitId ? 'staff.open' : 'staff.work.start') | t) + ': ' + x.patient.fullName" (click)="open(x)">{{ (x.visitId ? 'staff.open' : 'staff.work.start') | t }}</button></li>
          } @empty {<li class="rc-muted">{{ 'staff.work.nobody' | t }}</li>}</ul></section>
        @if (d.later.length) {
          <section class="rc-card rc-stack" aria-labelledby="m-later"><h2 id="m-later">{{ 'staff.work.later' | t }}</h2>
            <ul>@for (x of d.later; track x.id) {<li><span><strong>{{ x.time }}</strong>&ngsp;<a [routerLink]="['/patients', x.patient.id]">{{ x.patient.fullName }}</a><br /><span class="rc-muted">{{ x.service }}</span></span></li>}</ul></section>
        }
        @if (d.unsigned.length) {
          <section class="rc-card rc-stack" aria-labelledby="m-unsigned"><h2 id="m-unsigned">{{ 'staff.work.unsigned' | t }}</h2>
            <ul>@for (x of d.unsigned; track x.id) {<li><span><a [routerLink]="['/visits', x.id]">{{ x.patient.fullName }}</a><br /><span class="rc-muted">{{ x.visit.day | day }}, {{ x.visit.time }}</span></span></li>}</ul></section>
        }
        @if (d.followUps.length) {
          <section class="rc-card rc-stack" aria-labelledby="m-follow"><h2 id="m-follow">{{ 'staff.work.followUps' | t }}</h2>
            <ul>@for (x of d.followUps; track x.id) {<li><span><a [routerLink]="['/patients', x.patient.id]">{{ x.patient.fullName }}</a><br /><span class="rc-muted">{{ x.dueOn | day }}@if (x.reason) {, {{ x.reason }}}</span></span></li>}</ul></section>
        }
      </div>
    }
  `,
  styles: `
    .lists { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); align-items: start; gap: var(--rc-space-4); }
    ul { display: grid; margin: 0; padding: 0; list-style: none; }
    li { display: flex; align-items: center; justify-content: space-between; gap: var(--rc-space-3); min-block-size: var(--rc-target); padding-block: var(--rc-space-2); overflow-wrap: anywhere; } li + li { border-block-start: 1px solid var(--rc-border); }
    a { font-weight: 600; }
  `,
})
export class MyWorkView {
  private readonly api = inject(ClinicalApi);
  protected readonly branch = inject(BranchStore);
  protected readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.myWork(params) });
  protected readonly state = new FormState(inject(FormBuilder).group({}));

  constructor() {
    onLiveChange(this.branch.id, ['appointment.changed', 'queue.changed', 'visit.changed'], () => this.data.reload());
  }
  protected open = (x: Ticket) => this.state.submit(() => this.api.open({ ticketId: x.id }));
}
