import { ChangeDetectionStrategy, Component, computed, effect, inject, resource, signal, viewChild } from '@angular/core';
import { FormBuilder, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { IDENTIFIER_KINDS, type IdentifierKind, type Patient, PATIENT_STATUSES, type PatientLine, type PatientStatus, type Sex, SEXES } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { injectSaved, orNull, refill, toggle } from '../forms';
import { PatientApi, PICTURE_TYPES } from '../patient-api';
import { type Birth, BirthField, validBirth } from './birth-field';
import { PatientFinder } from './patient-finder';
import { IDENTIFIER_LABEL, PATIENT_STATUS_LABEL, SEX_LABEL } from './patient-text';
import { PatientStore } from './patient.store';

/** Contact details, identity numbers, contacts, photo; for owners and admins also who may open the record, and merging. */
@Component({
  selector: 'rc-patient-details',
  imports: [Alert, BirthField, Dialog, Field, Icon, InputDirective, LoadState, PatientFinder, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './details.page.html',
  styles: `:host { display: block; } .contact { padding-block-start: var(--rc-space-3); border-block-start: 1px solid var(--rc-border); }`,
})
export default class DetailsPage {
  protected readonly store = inject(PatientStore);
  protected readonly clinic = inject(ClinicStore);
  private readonly api = inject(PatientApi);
  private readonly clinicApi = inject(ClinicApi);
  private readonly router = inject(Router);
  private readonly notices = injectSaved();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly sexes = SEXES;
  protected readonly sexLabel = SEX_LABEL;
  protected readonly statuses = PATIENT_STATUSES;
  protected readonly statusLabel = PATIENT_STATUS_LABEL;
  protected readonly identifierKinds = IDENTIFIER_KINDS;
  protected readonly identifierLabel = IDENTIFIER_LABEL;
  protected readonly toggle = toggle;

  private contact = (c?: Patient['contacts'][number]) => this.fb.group({
    fullName: [c?.fullName ?? '', Validators.required], relation: [c?.relation ?? '', Validators.required], phone: [c?.phone ?? ''], guardian: [c?.guardian ?? false],
  });
  protected readonly form = this.fb.group({
    fullName: ['', [Validators.required, Validators.minLength(2)]], sex: ['unknown' as Sex], birth: [{ date: '', estimated: false } as Birth, validBirth],
    phone: ['', [Validators.required, Validators.minLength(5)]], email: ['', Validators.email], wantsWhatsapp: [false], address: [''], status: ['active' as PatientStatus],
    identifiers: this.fb.group<Record<IdentifierKind, string>>({ national_id: '', passport: '', insurance: '', other: '' }),
    contacts: this.fb.array([this.contact()]),
  });
  protected readonly state = new FormState(this.form);

  constructor() {
    protectUnsaved(() => this.form.dirty || this.restriction.dirty);
    effect(() => {
      const p = this.store.patient();
      if (!p) return;
      if (!this.form.dirty) {
        this.form.controls.contacts.clear();
        p.contacts.forEach((c) => this.form.controls.contacts.push(this.contact(c)));
        this.form.patchValue({
          ...p, email: p.email ?? '', address: p.address ?? '', birth: { date: p.birthDate, estimated: p.birthEstimated }, contacts: undefined,
          identifiers: Object.fromEntries(IDENTIFIER_KINDS.map((k) => [k, p.identifiers.find((i) => i.kind === k)?.value ?? ''])),
        });
      }
      refill(this.restriction, { restricted: p.restricted, userIds: p.restrictedTo ?? [] });
      if (this.store.manages()) this.form.enable();
      else this.form.disable();
    });
  }
  protected addContact(): void {
    this.form.controls.contacts.push(this.contact());
    this.form.markAsDirty();
  }
  protected removeContact(i: number): void {
    this.form.controls.contacts.removeAt(i);
    this.form.markAsDirty();
  }
  protected async save(p: Patient): Promise<void> {
    const { birth, identifiers, ...rest } = this.form.getRawValue();
    const saved = await this.state.submit(() => this.api.save(p.id, {
      ...rest, version: p.version, birthDate: birth.date, birthEstimated: birth.estimated, address: orNull(rest.address),
      identifiers: IDENTIFIER_KINDS.flatMap((kind) => (identifiers[kind].trim() ? [{ kind, value: identifiers[kind].trim() }] : [])),
    }));
    if (saved) this.done();
  }
  private done(): void {
    this.notices.saved();
    this.store.data.reload();
  }

  // ---- Photo
  protected readonly pictureTypes = PICTURE_TYPES;
  protected readonly photoState = new FormState(inject(FormBuilder).group({}));
  protected async photo(p: Patient, input: HTMLInputElement | null): Promise<void> {
    const file = input?.files?.[0];
    if (input && !file) return;
    const saved = await this.photoState.submit(async () => this.api.setPhoto(p.id, file ? await this.api.upload(file) : null));
    if (input) input.value = '';
    if (saved !== undefined) this.done();
  }

  // ---- Who may open the record: owners decide
  protected readonly restriction = this.fb.group({ restricted: [false], userIds: [[] as string[]] });
  protected readonly restrictionState = new FormState(this.restriction);
  protected readonly people = resource({ params: () => (this.clinic.isOwner() ? {} : undefined), loader: () => this.clinicApi.people() });
  protected async restrict(p: Patient): Promise<void> {
    const { restricted, userIds } = this.restriction.getRawValue();
    if ((await this.restrictionState.submit(() => this.api.restrict(p.id, p.version, restricted, restricted ? userIds : []))) !== undefined) this.done();
  }

  // ---- Merging
  private readonly mergeDialog = viewChild.required<Dialog>('mergeDialog');
  protected readonly choosing = signal(false);
  protected readonly target = signal<PatientLine | null>(null);
  protected readonly mergeState = new FormState(inject(FormBuilder).group({}));
  protected readonly toItself = computed(() => this.target()?.id === this.store.id());
  protected startMerge(): void {
    this.target.set(null);
    this.mergeState.reset();
    this.choosing.set(true);
    this.mergeDialog().open();
  }
  protected async merge(p: Patient): Promise<void> {
    const target = this.target();
    if (!target || (await this.mergeState.submit(() => this.api.merge(p.id, target.id))) === undefined) return;
    this.form.markAsPristine();
    this.restriction.markAsPristine();
    this.mergeDialog().close();
    this.notices.saved();
    void this.router.navigate(['/patients', target.id]);
  }
}
