import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, resource, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { FirstSignIn, ModuleCode, Person, PersonModule, Role } from '@rivecore/contracts';
import { Alert, Field, Icon, InputDirective, LoadState, TableCards } from '@rivecore/ui';
import { TemporaryPasswordDialog } from '@rivecore/web-auth';
import { ApiError, FormState, I18n, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { type Access, ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { PICTURE_TYPES, PatientApi } from '../patient-api';
import { PortalDeskApi } from '../portal-api';
import { PrivateImage } from '../private-image';
import { PersonEnd, type PersonStep } from './person-end';
import { MODULE_LABEL, MODULE_TEXT, PERSON_LABEL } from './person-label';
import { AMOUNT, injectNotices, orNull, refill, toggle } from './shared';

/** A service this person offers, with their own fee; '' = the service's price. */
interface Offer {
  id: string;
  price: string;
}
const wrongPrice = (o: Offer) => !!o.price && !AMOUNT.test(o.price);
const validPrices: ValidatorFn = (c) => ((c.value as Offer[]).some(wrongPrice) ? { price: true } : null);

/** Invites someone, or changes one person: access, seeing patients, sign-in. */
@Component({
  selector: 'rc-person-page',
  imports: [Alert, DatePipe, Field, Icon, InputDirective, LoadState, PersonEnd, PrivateImage, ReactiveFormsModule, RouterLink, TableCards, TemporaryPasswordDialog, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './person.page.html',
  styles: `:host { display: block; } .back { margin-block-end: var(--rc-space-3); } .price { inline-size: 8rem; } .modules { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 19rem), 1fr)); gap: var(--rc-space-3) var(--rc-space-6); margin-block-start: var(--rc-space-3); } .first label + label { margin-block-start: var(--rc-space-3); } .full { margin-block-end: var(--rc-space-4); }`,
})
export default class PersonPage {
  /** Missing on the "new" page. */
  readonly id = input<string>();
  protected readonly store = inject(ClinicStore);
  private readonly api = inject(ClinicApi);
  private readonly portal = inject(PortalDeskApi);
  private readonly files = inject(PatientApi);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  private readonly notices = injectNotices();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly toggle = toggle;
  protected readonly label = PERSON_LABEL;
  protected readonly wrongPrice = wrongPrice;

  protected readonly data = resource({
    params: () => ({ id: this.id() }),
    loader: async ({ params: { id } }) => {
      const [reference, branches, services, people] = await Promise.all([this.api.reference(), this.api.branches(), this.api.services(), id ? this.api.people() : []]);
      const person = people.find((p) => p.id === id) ?? null;
      if (id && !person) throw new ApiError(404, 'not_found', this.i18n.t('staff.person.notFound'));
      return { reference, branches, services, person };
    },
  });

  protected readonly access = this.fb.group({
    fullName: ['', Validators.required], email: ['', [Validators.required, Validators.email]], roles: [[] as Role[], Validators.required], branchIds: [[] as string[]], modules: [[] as PersonModule[]],
  });
  /** Only asked for a new person. */
  protected readonly firstSignIn = signal<FirstSignIn>('invitation');
  private readonly temporary = viewChild.required(TemporaryPasswordDialog);
  protected readonly full = computed(() => {
    const places = this.data.hasValue() && !this.id() ? this.data.value().reference.places : null;
    return !!places && places.used >= places.max;
  });
  protected readonly accessState = new FormState(this.access);
  private readonly chosen = toSignal(this.access.controls.roles.valueChanges, { initialValue: [] as Role[] });
  protected readonly isSelf = computed(() => !!this.id() && this.id() === this.store.clinic()?.user.id);
  /** Nobody widens their own access; an owner may take on more roles. */
  protected readonly locked = computed(() => this.isSelf() && !this.store.isOwner());
  /** Only what this person may give; what somebody already has stays visible. */
  protected readonly roles = computed(() =>
    this.data.hasValue()
      ? this.data.value().reference.roles.filter((r) => this.data.value()?.person?.roles.includes(r.code) || (r.code === 'owner' ? this.store.isOwner() : !r.everyBranch || this.store.can('branch.all')))
      : []);
  protected readonly everyBranch = computed(() => this.roles().some((r) => r.everyBranch && this.chosen().includes(r.code)));

  // ---- Modules: what the roles bring, and what was chosen differently for this person.
  protected readonly moduleLabel = MODULE_LABEL;
  protected readonly moduleText = MODULE_TEXT;
  private readonly differs = toSignal(this.access.controls.modules.valueChanges, { initialValue: [] as PersonModule[] });
  protected readonly modules = computed(() => {
    if (!this.data.hasValue() || !this.chosen().length || this.chosen().includes('owner')) return [];
    const had = this.data.value().person?.modules ?? [];
    return this.data.value().reference.modules.filter((m) => m.inPlan).map((m) => {
      const byRole = m.roles.some((r) => this.chosen().includes(r)), on = this.differs().find((d) => d.code === m.code)?.on ?? byRole;
      return { ...m, byRole, on, changed: on !== byRole, fixed: !on && !byRole && !m.mayAdd && !had.some((h) => h.code === m.code && h.on) };
    });
  });
  protected readonly modulesChanged = computed(() => this.modules().some((m) => m.changed));
  protected setModule(code: ModuleCode, on: boolean): void {
    const all = this.modules(), wanted = new Map(this.access.controls.modules.value.map((d) => [d.code, d.on]));
    wanted.set(code, on);
    // Appointments, visits, billing and the pharmacy work with patients: they come and go together.
    if (on && all.find((m) => m.code === code)?.needsPatients) wanted.set('patients', true);
    if (!on && code === 'patients') all.filter((m) => m.needsPatients && m.on).forEach((m) => wanted.set(m.code, false));
    this.setModules([...wanted].map(([c, value]) => ({ code: c, on: value })));
  }
  protected setModules(modules: PersonModule[]): void {
    this.access.controls.modules.setValue(modules);
    this.access.controls.modules.markAsDirty();
  }
  /** Only the differences are kept: after another role some of them say nothing any more. */
  private moduleChoice(): PersonModule[] {
    const roles = this.access.controls.roles.value, all = this.data.hasValue() ? this.data.value().reference.modules : [];
    return roles.includes('owner') ? [] : this.access.controls.modules.value.filter((d) => d.on !== !!all.find((m) => m.code === d.code)?.roles.some((r) => roles.includes(r)));
  }

  protected readonly practice = this.fb.group({
    active: [false], title: [''], registrationNo: [''], portalVisible: [true], about: ['', Validators.maxLength(600)], specialties: [[] as string[]], services: [[] as Offer[], validPrices],
  });
  protected readonly practiceState = new FormState(this.practice);
  protected readonly sees = toSignal(this.practice.controls.active.valueChanges, { initialValue: false });
  protected readonly signInState = new FormState(this.fb.group({}));

  constructor() {
    protectUnsaved(() => this.access.dirty || this.practice.dirty);
    effect(() => {
      if (!this.data.hasValue()) return;
      const { person, branches } = this.data.value();
      // The only branch is the obvious choice.
      refill(this.access, person ?? { fullName: '', email: '', roles: [], branchIds: branches.length === 1 ? [branches[0].id] : [], modules: [] });
      const p = person?.practitioner;
      refill(this.practice, {
        active: !!p?.active, title: p?.title ?? '', registrationNo: p?.registrationNo ?? '', portalVisible: p?.portalVisible ?? true, about: p?.about ?? '',
        specialties: p?.specialties ?? [], services: p?.services.map((s) => ({ id: s.id, price: s.price ?? '' })) ?? [],
      });
      if (person) this.access.controls.email.disable();
      if (this.locked()) this.access.disable();
    });
  }

  protected async saveAccess(person: Person | null): Promise<void> {
    if (!this.everyBranch() && !this.access.controls.branchIds.value.length) this.access.controls.branchIds.setErrors({ required: true });
    else this.access.controls.branchIds.setErrors(null);
    const { email, ...form } = this.access.getRawValue(), access = { ...form, modules: this.moduleChoice() };
    const data: Access = this.everyBranch() ? { ...access, branchIds: [] } : access;
    if (person) {
      if ((await this.accessState.submit(() => this.api.savePerson(person.id, person.version, data))) === undefined) return;
      this.notices.saved();
      if (this.isSelf()) await this.store.refresh();
      this.data.reload();
    } else {
      const added = await this.accessState.submit(() => this.api.addPerson({ ...data, email, firstSignIn: this.firstSignIn() }));
      if (!added) return;
      if ('temporary' in added) {
        this.added = added.id;
        this.temporary().open({ fullName: data.fullName, email }, () => this.api.temporaryPassword(added.id), added.temporary);
        return;
      }
      this.notices.invited(added.emailSent, email);
      void this.router.navigate(['/settings/staff', added.id]);
    }
  }

  protected expired = (until: string) => Date.parse(until) <= Date.now();
  private added = '';
  protected givePassword(p: Person): void {
    this.temporary().open(p, () => this.api.temporaryPassword(p.id));
  }
  /** The password was read; on with the person. */
  protected given(): void {
    if (this.id()) this.data.reload();
    else void this.router.navigate(['/settings/staff', this.added]);
  }

  protected offer = (id: string) => this.practice.controls.services.value.find((s) => s.id === id);
  protected setOffer(id: string, on: boolean, price = ''): void {
    const c = this.practice.controls.services;
    const others = c.value.filter((s) => s.id !== id);
    c.setValue(on ? [...others, { id, price: price.trim() }] : others);
    c.markAsDirty();
  }
  protected async savePractice(person: Person): Promise<void> {
    const { active, portalVisible, specialties, services, ...text } = this.practice.getRawValue();
    const saved = await this.practiceState.submit(() =>
      this.api.savePractitioner(person.id, {
        version: person.practitioner?.version ?? null, active, portalVisible, specialties, title: orNull(text.title), registrationNo: orNull(text.registrationNo), about: orNull(text.about),
        services: person.practitioner ? services.map((s) => ({ id: s.id, price: s.price || null })) : null,
      }));
    if (!saved) return;
    this.notices.saved();
    this.data.reload();
  }

  protected readonly pictures = PICTURE_TYPES;
  protected readonly photoState = new FormState(this.fb.group({}));
  protected readonly photoVersion = signal(0);
  protected async photo(p: Person, input: HTMLInputElement | null): Promise<void> {
    const file = input?.files?.[0];
    if (input && !file) return;
    const saved = await this.photoState.submit(async () => this.portal.setPhoto(p.id, file ? await this.files.upload(file) : null));
    if (input) input.value = '';
    if (saved === undefined) return;
    this.photoVersion.update((v) => v + 1);
    this.notices.saved();
    this.data.reload();
  }

  protected ended(step: PersonStep): void {
    if (step === 'delete') void this.router.navigateByUrl('/settings/staff');
    else this.data.reload();
  }
  protected async resetTwoStep(p: Person): Promise<void> {
    if ((await this.signInState.submit(() => this.api.resetTwoStep(p.id))) === undefined) return;
    this.notices.saved();
    this.data.reload();
  }
  protected async inviteAgain(p: Person): Promise<void> {
    const invited = await this.signInState.submit(() => this.api.inviteAgain(p.id));
    if (invited) this.notices.invited(invited.emailSent, p.email);
  }
}
