import { computed, inject, Injectable, resource, signal } from '@angular/core';
import { ClinicStore } from '../clinic.store';
import { PatientApi } from '../patient-api';

/** The patient whose record is open, shared by the pages of the record. */
@Injectable()
export class PatientStore {
  readonly id = signal('');
  private readonly api = inject(PatientApi);
  private readonly clinic = inject(ClinicStore);
  readonly data = resource({ params: () => this.id() || undefined, loader: ({ params }) => this.api.patient(params) });
  readonly patient = computed(() => (this.data.hasValue() ? this.data.value() : null));
  private readonly open = computed(() => !!this.patient() && !this.patient()?.mergedInto && this.clinic.clinic()?.status !== 'read_only');
  /** Details, documents, consents and alerts. */
  readonly manages = computed(() => this.open() && this.clinic.can('patient.manage'));
  /** What the patient sees in the portal. */
  readonly online = computed(() => this.clinic.online());
  /** The tooth chart and treatment plans. */
  readonly charts = computed(() => this.open() && this.clinic.charts() && this.clinic.can('emr.write'));
  /** Allergies are added by who prepares a patient; the rest, and every change, by who reads the record. */
  readonly records = computed(() => this.open() && this.clinic.can('emr.vitals'));
}
