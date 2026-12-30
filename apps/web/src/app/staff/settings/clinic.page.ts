import { ChangeDetectionStrategy, Component, computed, effect, inject, resource, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { type Role, type Settings, type Theme, THEMES } from '@rivecore/contracts';
import { formatMoney } from '@rivecore/domain';
import { Alert, Field, InputDirective, LoadState, TabPage, TabPages } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { PatientApi, PICTURE_TYPES } from '../patient-api';
import { PrivateImage } from '../private-image';
import { injectNotices, orNull, refill, toggle } from './shared';

const THEME_LABEL: Record<Theme, string> = { teal: 'staff.theme.teal', indigo: 'staff.theme.indigo', forest: 'staff.theme.forest' };

/** Every currency the browser knows, by name: "PKR, Pakistani Rupee". */
function currencyList(): { code: string; label: string }[] {
  const names = new Intl.DisplayNames('en', { type: 'currency' });
  return Intl.supportedValuesOf('currency').map((code) => ({ code, label: `${code}, ${names.of(code)}` }));
}

@Component({
  selector: 'rc-clinic-settings-page',
  imports: [Alert, Field, InputDirective, LoadState, PrivateImage, ReactiveFormsModule, TabPage, TabPages, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './clinic.page.html',
  styles: `:host { display: block; }`,
})
export default class ClinicSettingsPage {
  private readonly api = inject(ClinicApi);
  protected readonly store = inject(ClinicStore);
  private readonly notices = injectNotices();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly themes = THEMES;
  protected readonly themeLabel = THEME_LABEL;
  protected readonly toggle = toggle;
  protected readonly settings = resource({ loader: () => this.api.settings() });
  protected readonly reference = resource({ loader: () => this.api.reference() });

  protected readonly profile = this.fb.group({
    name: ['', [Validators.required, Validators.minLength(2)]], theme: ['teal' as Theme], legalName: [''], taxNumber: [''], phone: [''], email: ['', Validators.email], website: [''],
  });
  protected readonly profileState = new FormState(this.profile);
  protected readonly security = this.fb.group({ idleMinutes: [30, [Validators.required, Validators.min(5), Validators.max(240)]], twoStepRoles: [[] as Role[]], oneDevice: [true] });
  protected readonly securityState = new FormState(this.security);

  protected readonly money = this.fb.group({ currency: ['', Validators.required], confirmed: [false] });
  protected readonly moneyState = new FormState(this.money);
  protected readonly picked = toSignal(this.money.controls.currency.valueChanges, { initialValue: '' });
  protected readonly sure = toSignal(this.money.controls.confirmed.valueChanges, { initialValue: false });
  protected readonly currencies = currencyList();
  protected readonly example = computed(() => (this.picked() ? formatMoney('1250.50', this.picked(), this.store.clinic()?.locale) : ''));

  private readonly files = inject(PatientApi);
  protected readonly pictureTypes = PICTURE_TYPES;
  protected readonly logoState = new FormState(this.fb.group({}));
  protected readonly logoVersion = signal(0);
  protected async logo(input: HTMLInputElement | null): Promise<void> {
    const file = input?.files?.[0];
    if (input && !file) return;
    const saved = await this.logoState.submit(async () => this.files.setLogo(file ? await this.files.upload(file) : null));
    if (input) input.value = '';
    if (saved === undefined) return;
    this.logoVersion.update((v) => v + 1);
    this.notices.saved();
  }

  constructor() {
    protectUnsaved(() => this.profile.dirty || this.security.dirty || this.money.dirty);
    effect(() => {
      if (!this.settings.hasValue()) return;
      const s = this.settings.value();
      const text = Object.fromEntries(Object.entries(s.profile).map(([k, v]) => [k, v ?? '']));
      refill(this.profile, { name: s.name, theme: s.theme, ...text });
      refill(this.money, { currency: s.currency, confirmed: false });
      refill(this.security, { idleMinutes: s.security.idleMinutes, twoStepRoles: s.security.twoStepRoles, oneDevice: s.security.oneDevice });
    });
  }

  protected async saveProfile(s: Settings): Promise<void> {
    const { name, theme, ...rest } = this.profile.getRawValue();
    const data = { name, theme, ...Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, orNull(v)])) };
    await this.saved(await this.profileState.submit(() => this.api.saveSettings('profile', s.version, data)));
  }
  protected async saveSecurity(s: Settings): Promise<void> {
    await this.saved(await this.securityState.submit(() => this.api.saveSettings('security', s.version, { ...s.security, ...this.security.getRawValue() })));
  }
  protected async saveCurrency(s: Settings): Promise<void> {
    const { currency, confirmed } = this.money.getRawValue();
    await this.saved(await this.moneyState.submit(() => this.api.saveCurrency(s.version, currency, confirmed)));
  }
  private async saved(result: unknown): Promise<void> {
    if (!result) return;
    this.notices.saved();
    this.settings.reload();
    // The name, the look and the idle limit are in use on this very screen.
    await this.store.refresh();
  }
}
