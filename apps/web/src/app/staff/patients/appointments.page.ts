import { ChangeDetectionStrategy, Component, computed, inject, resource, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { addDays } from '@rivecore/domain';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager } from '@rivecore/ui';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe, statusOf } from '../appointment-text';
import { BranchStore } from '../branch.store';
import { injectSaved } from '../forms';
import { SchedulingApi } from '../scheduling-api';
import { today } from './patient-text';
import { PatientStore } from './patient.store';

/** A patient's visits, past and planned, and when to call them in again. */
@Component({
  selector: 'rc-patient-appointments',
  imports: [Alert, DayPipe, Dialog, Field, Icon, InputDirective, LoadState, Pager, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (store.patient(); as p) {
      <div class="rc-row">
        @if (!p.mergedInto && p.status !== 'deceased') {
          <a class="rc-btn rc-btn-primary" routerLink="/appointments/new" [state]="handOver()"><rc-icon name="plus" />{{ 'staff.visit.book' | t }}</a>
          <a class="rc-btn" routerLink="/appointments/walk-in" [state]="handOver()">{{ 'staff.new.walkIn' | t }}</a>
          <button type="button" class="rc-btn" (click)="plan()">{{ 'staff.recall.plan' | t }}</button>
        }
      </div>
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @if (data.value().recalls.length) {
          <section class="rc-card rc-stack" aria-labelledby="a-recalls"><h2 id="a-recalls">{{ 'staff.recall.title' | t }}</h2>
            <ul>@for (r of data.value().recalls; track r.id) {<li><span><strong>{{ r.reason }}</strong>&ngsp;<span class="rc-muted">{{ r.dueOn | day }}</span></span></li>}</ul></section>
        }
        @for (g of groups; track g.title) {
          <section class="rc-card rc-stack" [attr.aria-label]="g.title | t"><h2>{{ g.title | t }}</h2>
            <ul>
              @for (a of g.pages.rows(); track a.id) {
                <li><span><a routerLink="/appointments" [queryParams]="{ day: a.day, open: a.id }">{{ a.day | day }}, {{ a.from }}</a><br /><span class="rc-muted">{{ a.service }}, {{ a.practitioner }}, {{ a.branch }}</span></span>
                  <span class="rc-badge" [class]="statusOf(a).badge"><rc-icon [name]="statusOf(a).icon" />{{ statusOf(a).label | t }}</span></li>
              } @empty {<li class="rc-muted">{{ g.empty | t }}</li>}
            </ul><rc-pager [of]="g.pages" /></section>
        }
      }
    }
    <rc-dialog #dialog [heading]="'staff.recall.plan' | t">
      <form id="plan-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        <p class="rc-muted">{{ 'staff.recall.text' | t }}</p>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'staff.recall.reason' | t" [hint]="'staff.recall.reasonHint' | t" [error]="state.error('reason')" [required]="true"><input rcInput formControlName="reason" maxlength="200" autocomplete="off" /></rc-field>
        <rc-field [label]="'staff.recall.due' | t" [error]="state.error('dueOn')" [required]="true"><input rcInput type="date" formControlName="dueOn" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="plan-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `
    ul { display: grid; margin: 0; padding: 0; list-style: none; }
    li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--rc-space-2); min-block-size: var(--rc-target); padding-block: var(--rc-space-2); }
    li + li { border-block-start: 1px solid var(--rc-border); }
    li a { display: inline-block; padding-block: var(--rc-space-2); font-weight: 600; }
  `,
})
export default class PatientAppointmentsPage {
  protected readonly store = inject(PatientStore);
  protected readonly statusOf = statusOf;
  private readonly api = inject(SchedulingApi);
  private readonly branch = inject(BranchStore);
  private readonly notices = injectSaved();
  protected readonly data = resource({ params: () => this.store.patient()?.id, loader: ({ params }) => this.api.ofPatient(params) });
  protected readonly handOver = computed(() => { const p = this.store.patient(); return p ? { patient: { id: p.id, mrn: p.mrn, fullName: p.fullName } } : {}; });
  private readonly all = computed(() => (this.data.hasValue() ? this.data.value().appointments : []));
  protected readonly groups = [
    { title: 'staff.visit.planned', empty: 'staff.visit.nonePlanned', pages: listPages(() => this.all().filter((a) => a.upcoming).reverse()) },
    { title: 'staff.visit.past', empty: 'staff.visit.nonePast', pages: listPages(() => this.all().filter((a) => !a.upcoming)) },
  ];
  private readonly dialog = viewChild.required(Dialog);
  protected readonly form = inject(NonNullableFormBuilder).group({ reason: ['', Validators.required], dueOn: ['', Validators.required] });
  protected readonly state = new FormState(this.form);

  protected plan(): void {
    this.form.reset({ reason: '', dueOn: addDays(today(), 182) });
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const patientId = this.store.patient()?.id, branchId = this.branch.id();
    if (!patientId || !branchId || !(await this.state.submit(() => this.api.addRecall({ branchId, patientId, practitionerId: null, ...this.form.getRawValue() })))) return;
    this.dialog().close();
    this.notices.saved();
    this.data.reload();
  }
}
