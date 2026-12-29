import { ChangeDetectionStrategy, Component, inject, resource, signal, viewChild } from '@angular/core';
import { type AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { Category, Feature } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, TableCards } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi } from './platform-api';

/** One service per line: "Group; Service; minutes". */
const toLines = (services: Category['services']) => services.map((s) => `${s.group}; ${s.name}; ${s.durationMin}`).join('\n');
const toServices = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
  const [group = '', name = '', minutes = ''] = l.split(';').map((x) => x.trim());
  return { group, name, durationMin: Number(minutes) };
});
const readable = (c: AbstractControl<string>) => (toServices(c.value).every((s) => s.group && s.name && Number.isInteger(s.durationMin) && s.durationMin >= 5 && s.durationMin <= 480) ? null : { lines: true });

/** The kinds of clinic and what a new one starts with (docs 10.8). Clinics that work already are offered what is new. */
@Component({
  selector: 'rc-categories-page',
  imports: [Alert, Dialog, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'platform.kinds.title' | t }}</h1><div class="rc-row"><a class="rc-btn" routerLink="/platform/catalogue/medicines">{{ 'platform.medicines.title' | t }}</a>
      @if (api.isSuperAdmin()) {<button type="button" class="rc-btn rc-btn-primary" (click)="edit(null)"><rc-icon name="plus" />{{ 'platform.kinds.add' | t }}</button>}</div></div>
    <p class="rc-muted">{{ 'platform.kinds.text' | t }}</p>
    <rc-load-state [of]="kinds" />
    @if (kinds.hasValue()) {
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.kinds.title' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'platform.kinds.name' | t }}</th><th scope="col">{{ 'platform.kinds.module' | t }}</th><th scope="col" class="rc-num">{{ 'platform.kinds.services' | t }}</th><th scope="col">{{ 'platform.kinds.templates' | t }}</th><th scope="col" class="rc-num">{{ 'platform.clinics.title' | t }}</th>@if (api.isSuperAdmin()) {<th scope="col">{{ 'platform.action' | t }}</th>}</tr></thead>
        <tbody>@for (c of kinds.value(); track c.code) {<tr><th scope="row">{{ c.name }} @if (!c.isActive) {<span class="rc-badge">{{ 'platform.plans.notOffered' | t }}</span>}</th><td>{{ module(c.feature) }}</td><td class="rc-num">{{ c.services.length }}</td><td>{{ c.templates.join(', ') }}</td><td class="rc-num">{{ c.clinics }}</td>
          @if (api.isSuperAdmin()) {<td><button type="button" class="rc-btn" [attr.aria-label]="'platform.editLabel' | t: { name: c.name }" (click)="edit(c)">{{ 'platform.edit' | t }}</button></td>}</tr>}</tbody></table></div>
    }
    <rc-dialog [heading]="editing()?.name ?? ('platform.kinds.add' | t)">
      <form id="kind-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        @if (!editing()) {<rc-field [label]="'platform.field.code' | t" [hint]="'platform.field.codeHint' | t" [error]="state.error('code')" [required]="true"><input rcInput formControlName="code" autocomplete="off" autocapitalize="none" /></rc-field>}
        <rc-field [label]="'platform.kinds.name' | t" [error]="state.error('name')" [required]="true"><input rcInput formControlName="name" autocomplete="off" /></rc-field>
        <div class="rc-fields"><rc-field [label]="'platform.kinds.module' | t"><select rcInput formControlName="feature"><option value="">{{ 'platform.kinds.noModule' | t }}</option>@if (reference.hasValue()) {@for (f of reference.value().features; track f.code) {<option [value]="f.code">{{ f.name }}</option>}}</select></rc-field>
          <rc-field [label]="'platform.kinds.position' | t" [error]="state.error('position')"><input rcInput type="number" min="0" max="1000" formControlName="position" /></rc-field></div>
        <rc-field [label]="'platform.kinds.services' | t" [hint]="'platform.kinds.servicesHint' | t" [error]="state.error('services') && ('platform.kinds.wrong' | t)"><textarea rcInput rows="8" formControlName="services" spellcheck="false"></textarea></rc-field>
        <label class="rc-check"><input type="checkbox" formControlName="isActive" />{{ 'platform.plans.offered' | t }}</label>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'platform.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="kind-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'platform.save' | t }}</button>
    </rc-dialog>
  `,
})
export default class CategoriesPage {
  protected readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly kinds = resource({ loader: () => this.api.categories() });
  protected readonly reference = resource({ loader: () => this.api.reference() });
  protected module = (code: Feature | null) => (code && this.reference.hasValue() ? this.reference.value().features.find((f) => f.code === code)?.name : '') ?? '';
  protected readonly editing = signal<Category | null>(null);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly form = inject(NonNullableFormBuilder).group({
    code: ['', [Validators.required, Validators.pattern(/^[a-z_]{2,40}$/)]], name: ['', [Validators.required, Validators.minLength(2)]], feature: ['' as Feature | ''], position: [100, [Validators.required, Validators.min(0), Validators.max(1000)]], services: ['', readable], isActive: [true],
  });
  protected readonly state = new FormState(this.form);

  protected edit(c: Category | null): void {
    this.editing.set(c);
    this.form.reset(c ? { code: c.code, name: c.name, feature: c.feature ?? '', position: c.position, services: toLines(c.services), isActive: c.isActive } : undefined);
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const { code, feature, services, ...rest } = this.form.getRawValue();
    if ((await this.state.submit(() => this.api.saveCategory(this.editing(), code, { ...rest, feature: feature || null, services: toServices(services) }))) === undefined) return;
    this.dialog().close();
    this.toasts.success(this.i18n.t('platform.saved'));
    this.kinds.reload();
  }
}
