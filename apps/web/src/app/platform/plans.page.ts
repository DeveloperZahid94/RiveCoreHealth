import { ChangeDetectionStrategy, Component, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Feature, Plan } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, TableCards } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi } from './platform-api';

const limit = [Validators.required, Validators.min(1), Validators.max(10_000_000)];

@Component({
  selector: 'rc-plans-page',
  imports: [Alert, Dialog, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './plans.page.html',
})
export default class PlansPage {
  protected readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly plans = resource({ loader: () => this.api.plans() });
  protected readonly reference = resource({ loader: () => this.api.reference() });
  protected readonly editing = signal<Plan | null>(null);
  protected readonly dialog = viewChild.required<Dialog>('dialog');
  protected readonly form = inject(NonNullableFormBuilder).group({
    code: ['', [Validators.required, Validators.pattern(/^[a-z_]{2,40}$/)]],
    name: ['', [Validators.required, Validators.minLength(2)]],
    maxBranches: [1, limit],
    maxStaff: [5, limit],
    maxStorageMb: [2048, limit],
    isActive: [true],
    features: [[] as Feature[]],
  });
  protected readonly state = new FormState(this.form);

  protected names = (codes: Feature[]) => (this.reference.hasValue() ? this.reference.value().features.filter((f) => codes.includes(f.code)).map((f) => f.name).join(', ') : '');

  protected edit(plan: Plan | null): void {
    this.editing.set(plan);
    this.form.reset(plan ?? undefined);
    this.state.reset();
    if (plan) this.form.controls.code.disable();
    else this.form.controls.code.enable();
    this.dialog().open();
  }
  protected toggle(code: Feature, on: boolean): void {
    const c = this.form.controls.features;
    c.setValue(on ? [...c.value, code] : c.value.filter((x) => x !== code));
  }
  protected async save(): Promise<void> {
    const { code, ...input } = this.form.getRawValue();
    const plan = this.editing();
    const saved = await this.state.submit(() => (plan ? this.api.updatePlan(plan.code, plan.version, input) : this.api.createPlan(code, input)));
    if (saved === undefined) return;
    this.dialog().close();
    this.toasts.success(this.i18n.t('platform.saved'));
    this.plans.reload();
  }
}
