import { ChangeDetectionStrategy, Component, computed, inject, resource, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { localDay } from '@rivecore/domain';
import { Alert, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, protectUnsaved, ToastService, TranslatePipe } from '@rivecore/web-core';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { SchedulingApi } from '../scheduling-api';
import { type ChosenPatient, handedOver, PatientChoice } from './patient-choice';

/** Somebody without an appointment gets the next token. Only the patient is needed. */
@Component({
  selector: 'rc-walk-in-page',
  imports: [Alert, BranchPicker, Field, Icon, InputDirective, LoadState, PatientChoice, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.walkIn.title' | t }}</h1><rc-branch-picker /></div>
    <div class="rc-stack">
      <section class="rc-card rc-stack" aria-labelledby="w-patient"><h2 id="w-patient">{{ 'staff.book.patient' | t }}</h2><rc-patient-choice [(patient)]="patient" next="walk-in" /></section>
      <rc-load-state [of]="services" /><rc-load-state [of]="plan" />
      @if (services.hasValue() && plan.hasValue()) {
        <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
          <div class="rc-fields">
            <rc-field [label]="'staff.slots.practitioner' | t"><select rcInput formControlName="practitionerId"><option value="">{{ 'staff.book.anyone' | t }}</option>@for (p of people(); track p.id) {<option [value]="p.id">{{ p.name }}</option>}</select></rc-field>
            <rc-field [label]="'staff.walkIn.service' | t"><select rcInput formControlName="serviceId"><option value="">{{ 'staff.walkIn.noService' | t }}</option>@for (s of services.value(); track s.id) {<option [value]="s.id">{{ s.name }}</option>}</select></rc-field>
          </div>
          <rc-field [label]="'staff.book.note' | t" [hint]="'staff.book.noteHint' | t"><input rcInput formControlName="note" maxlength="300" autocomplete="off" /></rc-field>
          @if (missing()) {<rc-alert>{{ 'staff.book.choosePatient' | t }}</rc-alert>}
          @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
          <div class="rc-row">
            <button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()"><rc-icon name="check" />{{ 'staff.walkIn.save' | t }}</button>
            <a class="rc-btn" routerLink="/appointments/queue">{{ 'staff.cancel' | t }}</a>
          </div>
        </form>
      }
    </div>
  `,
  styles: `:host { display: block; }`,
})
export default class WalkInPage {
  private readonly api = inject(SchedulingApi);
  private readonly clinic = inject(ClinicApi);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly branch = inject(BranchStore);
  private readonly store = inject(ClinicStore);
  protected readonly patient = signal<ChosenPatient | null>(handedOver());
  protected readonly tried = signal(false);
  protected readonly missing = computed(() => this.tried() && !this.patient());
  protected readonly services = resource({ loader: () => this.clinic.services() });
  protected readonly plan = resource({ params: () => this.branch.branch(), loader: ({ params }) => this.api.calendar(params.id, localDay(new Date(), params.timezone), 1) });
  protected readonly form = inject(NonNullableFormBuilder).group({ practitionerId: [''], serviceId: [''], note: [''] });
  protected readonly state = new FormState(this.form);
  private readonly values = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  protected readonly people = computed(() => (this.plan.hasValue() ? this.plan.value().practitioners : []).filter((p) => p.active && (!this.values().serviceId || p.serviceIds.includes(this.values().serviceId ?? ''))));
  /** The same for every try; another patient is another walk-in. */
  private readonly key = computed(() => (this.patient(), crypto.randomUUID()));

  constructor() {
    protectUnsaved(() => this.form.dirty);
  }
  protected async save(): Promise<void> {
    this.tried.set(true);
    const patient = this.patient(), branchId = this.branch.id();
    if (!patient || !branchId) return;
    const { practitionerId, serviceId, note } = this.form.getRawValue();
    const ticket = await this.state.submit(() => this.api.walkIn(this.key(), { branchId, patientId: patient.id, practitionerId: practitionerId || null, serviceId: serviceId || null, note }));
    if (!ticket) return;
    this.toasts.success(this.i18n.t('staff.token.given', { n: ticket.number, name: ticket.patient.fullName }));
    void this.router.navigate(['/appointments/queue'], this.store.asksOnArrival(ticket) ? { state: { arrived: { id: ticket.id, patient: { fullName: ticket.patient.fullName } } } } : {});
  }
}
