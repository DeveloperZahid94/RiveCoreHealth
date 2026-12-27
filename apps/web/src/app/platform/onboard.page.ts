import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { type Theme, THEMES } from '@rivecore/contracts';
import { Alert, Field, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { THEME_LABEL } from './labels';
import { PlatformApi } from './platform-api';

const slugOf = (name: string) =>
  name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');

@Component({
  selector: 'rc-onboard-page',
  imports: [Alert, Field, InputDirective, LoadState, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './onboard.page.html',
  styles: `form { max-inline-size: 52rem; }`,
})
export default class OnboardPage {
  protected readonly themes = THEMES;
  protected readonly themeLabel = THEME_LABEL;
  protected readonly timezones = Intl.supportedValuesOf('timeZone');
  protected readonly currencies = Intl.supportedValuesOf('currency');
  private readonly api = inject(PlatformApi);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly options = resource({
    loader: async () => {
      const [reference, plans] = await Promise.all([this.api.reference(), this.api.plans()]);
      return { ...reference, plans: plans.filter((p) => p.isActive) };
    },
  });
  protected readonly form = inject(NonNullableFormBuilder).group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    slug: ['', [Validators.required, Validators.pattern(/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/)]],
    categories: [[] as string[], Validators.required],
    planCode: ['', Validators.required],
    trialDays: [14, [Validators.required, Validators.min(0), Validators.max(365)]],
    currency: ['', Validators.required],
    theme: ['teal' as Theme, Validators.required],
    branchName: ['Main', [Validators.required, Validators.minLength(2)]],
    timezone: [Intl.DateTimeFormat().resolvedOptions().timeZone, Validators.required],
    demo: [false],
    ownerName: ['', Validators.required],
    ownerEmail: ['', [Validators.required, Validators.email]],
  });
  protected readonly state = new FormState(this.form);
  private readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });

  /** Kinds of clinic whose module is not in the chosen plan, for example Dental on Starter. */
  protected readonly missing = computed(() => {
    if (!this.options.hasValue()) return [];
    const { categories, plans } = this.options.value();
    const plan = plans.find((p) => p.code === this.value().planCode);
    return plan ? categories.filter((c) => this.value().categories?.includes(c.code) && c.feature && !plan.features.includes(c.feature)).map((c) => c.name) : [];
  });

  protected suggestSlug(): void {
    const slug = this.form.controls.slug;
    if (!slug.dirty) slug.setValue(slugOf(this.form.controls.name.value));
  }
  protected toggle(code: string, on: boolean): void {
    const c = this.form.controls.categories;
    c.setValue(on ? [...c.value, code] : c.value.filter((x) => x !== code));
    c.markAsTouched();
  }
  protected async send(): Promise<void> {
    const created = await this.state.submit(() => this.api.onboard(this.form.getRawValue()));
    if (!created) return;
    if (created.emailSent) this.toasts.success(this.i18n.t('platform.onboard.done', { email: this.form.getRawValue().ownerEmail }));
    else this.toasts.error(this.i18n.t('platform.emailFailed'));
    void this.router.navigate(['/platform/clinics', created.id]);
  }
}
