import { ChangeDetectionStrategy, Component, computed, effect, inject, input, resource, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { localDay } from '@rivecore/domain';
import { Alert, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { ApiError, FormState, I18n, protectUnsaved, ToastService, TranslatePipe } from '@rivecore/web-core';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { SchedulingApi } from '../scheduling-api';
import { type ChosenPatient, handedOver, PatientChoice } from './patient-choice';
import { type Choice, SlotPicker } from './slot-picker';

/** Who, what for, when. From the calendar the time is already chosen; from a patient, the patient. */
@Component({
  selector: 'rc-book-page',
  imports: [Alert, BranchPicker, Field, Icon, InputDirective, LoadState, PatientChoice, ReactiveFormsModule, RouterLink, SlotPicker, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './book.page.html',
  styles: `:host { display: block; max-inline-size: 60rem; } h2 { font-size: var(--rc-text-lg); }`,
})
export default class BookPage {
  // From the address: what the calendar or the recall list already knows.
  readonly practitioner = input('');
  readonly day = input('');
  readonly time = input('');
  readonly recall = input('');
  private readonly api = inject(SchedulingApi);
  private readonly clinic = inject(ClinicApi);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly store = inject(ClinicStore);
  protected readonly branch = inject(BranchStore);
  private readonly picker = viewChild(SlotPicker);

  protected readonly patient = signal<ChosenPatient | null>(handedOver());
  protected readonly choice = signal<Choice | null>(null);
  protected readonly services = resource({ loader: () => this.clinic.services() });
  /** Who works in the branch, its rooms and its day. */
  protected readonly plan = resource({
    params: () => this.branch.branch(),
    loader: ({ params }) => this.api.calendar(params.id, localDay(new Date(), params.timezone), 1),
  });
  protected readonly form = inject(NonNullableFormBuilder).group({
    serviceId: ['', Validators.required], practitionerId: [''], roomId: [''], note: [''],
    times: [1, [Validators.required, Validators.min(1), Validators.max(26)]], everyWeeks: [1, [Validators.required, Validators.min(1), Validators.max(12)]],
  });
  protected readonly state = new FormState(this.form);
  protected readonly values = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  protected readonly people = computed(() => {
    const p = this.plan.hasValue() ? this.plan.value().practitioners : [], service = this.values().serviceId;
    return p.filter((x) => x.active && (!service || x.serviceIds.includes(service)));
  });
  /** Only services somebody here offers. */
  protected readonly offered = computed(() => {
    const p = this.plan.hasValue() ? this.plan.value().practitioners.filter((x) => x.active) : [];
    return this.services.hasValue() ? this.services.value().filter((s) => p.some((x) => x.serviceIds.includes(s.id))) : [];
  });
  protected readonly missing = signal('');
  /** The database refused the time; someone with the permission may insist. */
  protected readonly clash = signal(false);
  private key = crypto.randomUUID();
  private done = false;

  constructor() {
    protectUnsaved(() => !this.done && (this.form.dirty || !!this.choice()));
    effect(() => {
      if (this.practitioner()) this.form.controls.practitionerId.setValue(this.practitioner());
      if (this.practitioner() && this.day() && this.time()) this.choice.set({ practitionerId: this.practitioner(), day: this.day(), time: this.time() });
    });
    // Another branch, or a service this person does not offer: choose again.
    effect(() => {
      const c = this.choice(), people = this.people(), id = this.values().practitionerId;
      if (!this.plan.hasValue()) return;
      if (c && !people.some((p) => p.id === c.practitionerId)) this.choice.set(null);
      if (id && !people.some((p) => p.id === id)) this.form.controls.practitionerId.setValue('');
    });
    // What was chosen changed, so this is another booking, and the last answer no longer counts.
    effect(() => {
      this.choice(); this.values(); this.patient();
      this.key = crypto.randomUUID();
      this.clash.set(false);
      this.missing.set('');
    });
  }
  protected async save(overbook = false): Promise<void> {
    const patient = this.patient(), choice = this.choice(), branchId = this.branch.id();
    if (!branchId) return;
    if (!patient || !choice?.time) {
      this.missing.set(this.i18n.t(patient ? 'staff.book.chooseTime' : 'staff.book.choosePatient'));
      return;
    }
    const { times, everyWeeks, roomId, serviceId, note } = this.form.getRawValue();
    const booked = await this.state.submit(async () => {
      try {
        return await this.api.book(this.key, {
          branchId, patientId: patient.id, ...choice, serviceId, roomId: roomId || null, note, overbook, ...(times > 1 ? { repeat: { times, everyWeeks } } : {}), ...(this.recall() ? { recallId: this.recall() } : {}),
        });
      } catch (e) {
        if (e instanceof ApiError && ['slot_taken', 'outside_hours'].includes(e.code)) {
          this.clash.set(this.store.can('appointment.overbook'));
          this.picker()?.reload();
        }
        throw e;
      }
    });
    if (!booked) return void this.form.markAsDirty();
    this.done = true;
    this.toasts.success(this.i18n.t('staff.book.done', { what: this.picker()?.text(choice) ?? '' }));
    void this.router.navigate(['/appointments'], { queryParams: { day: choice.day, open: booked.id } });
  }
}
