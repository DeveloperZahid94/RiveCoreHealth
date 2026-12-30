import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, resource, signal, viewChild } from '@angular/core';
import { type AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { type ClinicDetail, type Feature, TENANT_STATUSES, type TenantStatus, type Theme, THEMES } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, TabPage, TabPages } from '@rivecore/ui';
import { TemporaryPasswordDialog } from '@rivecore/web-auth';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { AuditTable } from './audit-table';
import { ClinicBackups } from './clinic-backups';
import { ClinicMessages } from './clinic-messages';
import { ClinicPayments } from './clinic-payments';
import { ClinicPeople } from './clinic-people';
import { ClinicSite } from './clinic-site';
import { PERSON_LABEL, STATUS_LABEL, StatusBadge, THEME_LABEL } from './labels';
import { PlatformApi } from './platform-api';
import { SupportList } from './support-list';

/** The day a moment falls on here, as a date field wants it; the lists show the same day. */
const dayOf = (at: string | null) => {
  if (!at) return '';
  const d = new Date(at);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};
const limit = [Validators.min(1), Validators.max(10_000_000)];

/** One clinic: profile, plan with this clinic's exceptions, owners, status and history. */
@Component({
  selector: 'rc-clinic-page',
  imports: [Alert, AuditTable, ClinicBackups, ClinicMessages, ClinicPayments, ClinicPeople, ClinicSite, DatePipe, Dialog, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, RouterLink, StatusBadge, SupportList, TabPage, TabPages, TemporaryPasswordDialog, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './clinic.page.html',
  styles: `:host { display: block; } h1 { overflow-wrap: anywhere; } .back { margin-block-end: var(--rc-space-1); margin-inline-start: calc(-1 * var(--rc-space-4)); }`,
})
export default class ClinicPage {
  readonly id = input.required<string>();
  protected readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly themes = THEMES;
  protected readonly themeLabel = THEME_LABEL;
  protected readonly statusLabel = STATUS_LABEL;
  protected readonly personLabel = PERSON_LABEL;

  protected readonly clinic = resource({ params: () => this.id(), loader: ({ params }) => this.api.clinic(params) });
  protected readonly options = resource({
    loader: async () => {
      const [reference, plans] = await Promise.all([this.api.reference(), this.api.plans()]);
      return { ...reference, plans };
    },
  });
  /** Counts saves, so the history below loads again. */
  protected readonly saves = signal(0);
  protected readonly one = (n: number) => n + 1;

  protected readonly profile = this.fb.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    theme: ['teal' as Theme],
    categories: [[] as string[], Validators.required],
  });
  protected readonly profileState = new FormState(this.profile);

  protected readonly subscription = this.fb.group({
    planCode: ['', Validators.required],
    trialEndsAt: [''],
    paidUntil: [''],
    maxBranches: [null as number | null, limit],
    maxStaff: [null as number | null, limit],
    maxStorageMb: [null as number | null, limit],
  });
  protected readonly subscriptionState = new FormState(this.subscription);
  /** '' = as in the plan. */
  protected readonly modules = signal<Partial<Record<Feature, boolean>>>({});
  protected readonly plan = signal('');
  protected readonly planNow = computed(() => (this.options.hasValue() ? this.options.value().plans.find((p) => p.code === this.plan()) : undefined));

  protected readonly statusForm = this.fb.group({ status: ['' as TenantStatus, Validators.required], reason: ['', [Validators.required, Validators.minLength(3)]] });
  protected readonly statusState = new FormState(this.statusForm);
  protected readonly dialog = viewChild<Dialog>('statusDialog');
  protected readonly target = signal<TenantStatus>('suspended');

  constructor() {
    effect(() => {
      if (this.clinic.hasValue()) this.fill(this.clinic.value());
    });
    this.subscription.controls.planCode.valueChanges.subscribe((code) => this.plan.set(code));
  }
  private fill(c: ClinicDetail): void {
    // Saving one form loads the clinic again; what is typed in the other one stays.
    if (!this.profile.dirty) this.profile.reset({ name: c.name, theme: c.theme as Theme, categories: c.categories });
    if (!this.subscription.dirty) {
      this.subscription.reset({ planCode: c.planCode, trialEndsAt: dayOf(c.trialEndsAt), paidUntil: c.paidUntil ?? '', ...c.overrides });
      this.modules.set(c.featureOverrides);
    }
    if (!this.api.isSuperAdmin()) this.profile.disable();
    if (!this.api.managesPlans()) this.subscription.disable();
  }
  protected statusesFor = (now: TenantStatus) => TENANT_STATUSES.filter((s) => s !== now);

  protected toggleCategory(code: string, on: boolean): void {
    const c = this.profile.controls.categories;
    c.setValue(on ? [...c.value, code] : c.value.filter((x) => x !== code));
    c.markAsDirty();
    c.markAsTouched();
  }
  protected setModule(code: Feature, value: string): void {
    this.subscription.markAsDirty();
    this.modules.update((all) => {
      const next = { ...all };
      if (value) next[code] = value === 'on';
      else delete next[code];
      return next;
    });
  }

  protected saveProfile(c: ClinicDetail): Promise<void> {
    return this.save(this.profile, this.profileState, () => this.api.saveProfile(c.id, { version: c.version, ...this.profile.getRawValue() }));
  }
  protected saveSubscription(c: ClinicDetail): Promise<void> {
    const { trialEndsAt, paidUntil, ...rest } = this.subscription.getRawValue();
    return this.save(this.subscription, this.subscriptionState, () =>
      this.api.saveSubscription(c.id, {
        version: c.version, ...rest, features: this.modules(), paidUntil: paidUntil || null,
        trialEndsAt: !trialEndsAt ? null : trialEndsAt === dayOf(c.trialEndsAt) ? c.trialEndsAt : new Date(`${trialEndsAt}T23:59:59`).toISOString(),
      }));
  }
  private async save(form: AbstractControl, state: FormState, work: () => Promise<unknown>): Promise<void> {
    if ((await state.submit(work)) === undefined) return;
    form.markAsPristine();
    this.toasts.success(this.i18n.t('platform.saved'));
    this.refresh();
  }

  protected askStatus(status: TenantStatus): void {
    this.target.set(status);
    this.statusForm.reset({ status, reason: '' });
    this.statusState.reset();
    this.dialog()?.open();
  }
  protected async setStatus(c: ClinicDetail): Promise<void> {
    const { reason } = this.statusForm.getRawValue();
    if ((await this.statusState.submit(() => this.api.setStatus(c.id, this.target(), reason))) === undefined) return;
    this.dialog()?.close();
    this.toasts.success(this.i18n.t('platform.clinic.statusDone', { status: this.i18n.t(STATUS_LABEL[this.target()]) }));
    this.refresh();
  }
  protected async invite(c: ClinicDetail, userId: string, email: string): Promise<void> {
    try {
      const { emailSent } = await this.api.inviteOwner(c.id, userId);
      if (emailSent) this.toasts.success(this.i18n.t('platform.invited', { email }));
      else this.toasts.error(this.i18n.t('platform.emailFailed'));
    } catch (e) {
      this.toasts.error((e as Error).message);
    }
    this.refresh();
  }
  private readonly temporary = viewChild.required(TemporaryPasswordDialog);
  protected expired = (until: string) => Date.parse(until) <= Date.now();
  protected givePassword(c: ClinicDetail, owner: ClinicDetail['owners'][number]): void {
    this.temporary().open(owner, () => this.api.ownerPassword(c.id, owner.id));
  }
  protected refresh(): void {
    this.clinic.reload();
    this.saves.update((n) => n + 1);
  }
}
