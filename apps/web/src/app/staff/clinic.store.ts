import { HttpClient } from '@angular/common/http';
import { computed, DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { API_BASE, type Clinic, type Feature, type Permission } from '@rivecore/contracts';
import { KnownClinic } from '@rivecore/web-auth';
import { ApiError, IdleService, SessionWatch, StaffAuth } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';

/** The signed-in person's clinic: name, look, modules, permissions. */
@Injectable({ providedIn: 'root' })
export class ClinicStore {
  readonly clinic = signal<Clinic | null>(null);
  readonly name = computed(() => this.clinic()?.name);
  /** The clinic can write by WhatsApp to patients who agreed. */
  readonly whatsapp = computed(() => !!this.clinic()?.whatsapp);
  /** Address of the clinic's website, when it has one: the logo leads there. */
  readonly website = computed(() => (this.clinic()?.website ? `/c/${this.clinic()?.slug}` : null));
  /** To hide what a person cannot use. The database decides. */
  readonly can = (permission: Permission) => !!this.clinic()?.user.permissions.includes(permission);
  readonly has = (feature: Feature) => !!this.clinic()?.features.includes(feature);
  /** Clinic-wide settings, not only those of some branches. */
  readonly managesClinic = computed(() => this.can('settings.manage') && this.can('branch.all'));
  /** Works with appointments and the queue. */
  readonly schedules = computed(() => this.has('appointments') && this.can('appointment.manage'));
  /** Asks and measures before the doctor. */
  readonly prepares = computed(() => this.has('emr') && this.can('emr.vitals') && !this.readOnly());
  /** The patient is still at the desk: ask now. Who treats asks in the visit. */
  asksOnArrival = (ticket: { patient: { restricted: boolean } }) => this.prepares() && !this.treats() && !ticket.patient.restricted;
  /** Answers what comes in from the patient portal. */
  readonly online = computed(() => this.schedules() && this.has('portal') && this.can('patient.manage'));
  /** Opens visits, vitals and prescriptions. */
  readonly reads = computed(() => this.has('emr') && this.can('emr.view'));
  /** Writes visits. */
  readonly treats = computed(() => this.has('emr') && this.can('emr.write'));
  /** Does the work of the front desk. Who only treats sees their own patients on Today; the calendar stays open to them. */
  readonly desk = computed(() => this.schedules() && (!this.treats() || this.bills() || this.can('settings.manage')));
  /** Opens the tooth chart. */
  readonly charts = computed(() => this.reads() && this.has('dental'));
  readonly items = computed(() => (this.has('emr') || this.has('inventory')) && this.can('inventory.view'));
  /** Sees what is in stock. */
  readonly stocks = computed(() => this.has('inventory') && this.can('inventory.view'));
  readonly movesStock = computed(() => this.stocks() && this.can('inventory.manage') && !this.readOnly());
  readonly dispenses = computed(() => this.has('pharmacy') && this.can('pharmacy.dispense'));
  /** Opens invoices. */
  readonly bills = computed(() => this.has('billing') && this.can('billing.view'));
  /** Takes the money for what the pharmacy hands out, without the rest of billing. */
  readonly sells = computed(() => this.dispenses() && this.has('billing'));
  readonly finance = computed(() => this.has('billing') && this.can('report.finance'));
  /** Writes down what the clinic spends. */
  readonly spends = computed(() => this.has('expenses') && this.can('expense.manage'));
  /** Answers for the attendance and leave of others. */
  readonly leads = computed(() => this.has('attendance') && this.can('attendance.manage'));
  readonly paysPeople = computed(() => this.has('payroll') && this.can('payroll.manage'));
  readonly countsRx = computed(() => this.has('emr') && (this.can('report.operations') || this.can('report.own')));
  readonly countsVisits = computed(() => this.has('appointments') && (this.can('report.operations') || this.can('report.own')));
  readonly countsPatients = computed(() => this.can('report.operations'));
  readonly countsStock = computed(() => this.has('inventory') && this.can('report.stock'));
  /** Branches side by side and trends: a module of its own. */
  readonly compares = computed(() => this.has('reports') && this.can('report.operations'));
  readonly reports = computed(() => this.finance() || this.countsRx() || this.countsStock() || this.countsVisits() || this.countsPatients() || this.leads());
  /** Set for a guest from RiveCoreHealth, who can only look. */
  readonly guestUntil = computed(() => this.clinic()?.supportUntil ?? null);
  readonly readOnly = computed(() => this.clinic()?.status === 'read_only' || !!this.guestUntil());
  readonly isOwner = computed(() => !!this.clinic()?.user.roles.includes('owner'));
  private readonly http = inject(HttpClient);
  private readonly root = inject(DOCUMENT).documentElement;
  private readonly idle = inject(IdleService);
  private readonly auth = inject(StaffAuth);
  private readonly watch = inject(SessionWatch);
  private readonly known = inject(KnownClinic);

  /** False when the person was away for too long and is being signed out. */
  watchIdle = () => {
    this.watch.start(this.auth);
    return this.idle.start(this.auth, this.clinic()?.idleMinutes ?? 30);
  };
  async refresh(): Promise<void> {
    await this.load().catch(() => undefined); // the page itself has what it needs
    this.watchIdle();
  }
  async load(): Promise<void> {
    const clinic = await firstValueFrom(this.http.get<Clinic>(`${API_BASE}/staff/clinic`));
    this.clinic.set(clinic);
    this.root.dataset['theme'] = clinic.theme;
    // For the sign-in page of this device. A guest from RiveCoreHealth leaves no trace.
    if (!clinic.supportUntil) this.known.keep({ name: clinic.name, theme: clinic.theme, teeth: clinic.features.includes('dental'), slug: clinic.website ? clinic.slug : null });
  }
}

/** Loads the clinic before the first page; a suspended clinic gets the notice instead. */
export const clinicLoaded: CanActivateFn = async () => {
  const router = inject(Router);
  const store = inject(ClinicStore);
  try {
    await store.load();
    return store.watchIdle();
  } catch (e) {
    if (e instanceof ApiError && e.code === 'tenant_suspended') return router.createUrlTree(['/suspended']);
    throw e;
  }
};
/** Lets a page open only for people who can use it. */
export const allowed = (test: (store: ClinicStore) => boolean): CanActivateFn => () => test(inject(ClinicStore)) || inject(Router).createUrlTree(['/']);
