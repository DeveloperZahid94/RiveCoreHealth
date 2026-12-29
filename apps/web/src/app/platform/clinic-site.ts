import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, resource } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import type { ClinicDetail } from '@rivecore/contracts';
import { RouterLink } from '@angular/router';
import { Alert, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi } from './platform-api';

/** Gives a clinic a website template, also one that is not offered to all (docs 5.11). */
@Component({
  selector: 'rc-clinic-site',
  imports: [Alert, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="rc-card" aria-labelledby="c-site">
      <form class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        <h2 id="c-site">{{ 'platform.sites.give' | t }}</h2>
        <p class="rc-muted">{{ 'platform.sites.giveText' | t }}&ngsp;<a [href]="'/c/' + clinic().slug" target="_blank" rel="noopener">/c/{{ clinic().slug }}</a></p>
        <p><a class="rc-btn rc-btn-primary" [routerLink]="['/platform/clinics', clinic().id, 'website']"><rc-icon name="globe" />{{ 'platform.website.edit' | t }}</a></p>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-load-state [of]="templates" />
        @if (templates.hasValue()) {
          <div class="rc-fields"><rc-field [label]="'platform.sites.template' | t"><select rcInput formControlName="template"><option value="">{{ 'platform.sites.first' | t }}</option>
            @for (s of offered(); track s.code) {<option [value]="s.code" [selected]="s.code === form.controls.template.value">{{ s.name }}@if (!s.isActive) { ({{ 'platform.plans.notOffered' | t }})}</option>}</select></rc-field></div>
        }
        @if (api.isSuperAdmin()) {<div><button class="rc-btn" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'platform.sites.giveNow' | t }}</button></div>}
      </form>
    </section>
  `,
})
export class ClinicSite {
  readonly clinic = input.required<ClinicDetail>();
  readonly given = output();
  protected readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly templates = resource({ loader: () => this.api.siteTemplates() });
  /** For this kind of clinic, for every kind, and the one it has. */
  protected readonly offered = computed(() => (this.templates.hasValue() ? this.templates.value() : []).filter((s) => !s.category || this.clinic().categories.includes(s.category) || s.code === this.clinic().siteTemplate));
  protected readonly form = inject(NonNullableFormBuilder).group({ template: [''] });
  protected readonly state = new FormState(this.form);
  constructor() {
    effect(() => {
      const now = this.clinic().siteTemplate ?? '';
      if (!this.form.dirty) this.form.reset({ template: now });
      if (!this.api.isSuperAdmin()) this.form.disable();
    });
  }
  protected async save(): Promise<void> {
    const c = this.clinic();
    if ((await this.state.submit(() => this.api.giveSite(c.id, c.version, this.form.getRawValue().template || null))) === undefined) return;
    this.toasts.success(this.i18n.t('platform.saved'));
    this.given.emit();
  }
}
