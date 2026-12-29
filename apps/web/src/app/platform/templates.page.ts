import { ChangeDetectionStrategy, Component, inject, resource, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { SITE_DESIGNS, SITE_LOOKS, type SiteDesign, type SiteLook, type SiteTemplate } from '@rivecore/contracts';
import { Alert, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { DESIGN_LABEL, LOOK_LABEL, sitePicture, SiteWords, siteWords, siteWordsForm } from '@rivecore/web-site';
import { PlatformApi } from './platform-api';

/** The templates clinics choose their website from (docs 5.11): a design, colours and words. */
@Component({
  selector: 'rc-site-templates-page',
  imports: [Alert, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, SiteWords, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!writing()) {
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'platform.sites.title' | t }}</h1>
      @if (api.isSuperAdmin()) {<button type="button" class="rc-btn rc-btn-primary" (click)="edit(null)"><rc-icon name="plus" />{{ 'platform.sites.add' | t }}</button>}</div>
    <p class="rc-muted">{{ 'platform.sites.text' | t }}</p>
    <rc-load-state [of]="templates" />
    @if (templates.hasValue()) {
      <ul>
        @for (s of templates.value(); track s.code) {
          <li class="rc-card"><img [src]="picture(s.design, s.look)" alt="" width="480" height="300" loading="lazy" />
            <div class="rc-stack"><h2>{{ s.name }}</h2>
              <p>@if (!s.isActive) {<span class="rc-badge">{{ 'platform.plans.notOffered' | t }}</span>&ngsp;}<span class="rc-badge">{{ kind(s.category) || ('platform.sites.everyKind' | t) }}</span></p>
              <p>{{ s.description }}</p><p class="rc-muted">{{ 'platform.sites.used' | t: { n: s.clinics } }}</p>
              @if (api.isSuperAdmin()) {<div class="rc-row"><button type="button" class="rc-btn" [attr.aria-label]="'platform.editLabel' | t: { name: s.name }" (click)="edit(s)">{{ 'platform.edit' | t }}</button>
                <button type="button" class="rc-btn rc-btn-quiet" [attr.aria-label]="'platform.sites.copyLabel' | t: { name: s.name }" (click)="edit(s, true)">{{ 'platform.sites.copy' | t }}</button></div>}</div></li>
        }
      </ul>
    }
    } @else {
      <button type="button" class="rc-btn rc-btn-quiet" (click)="writing.set(false)"><rc-icon name="back" />{{ 'platform.sites.title' | t }}</button>
      <h1 class="rc-page-title">{{ editing()?.name ?? ('platform.sites.add' | t) }}</h1>
      <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <img class="preview" [src]="picture(form.controls.design.value, form.controls.look.value)" alt="" width="480" height="300" />
        @if (!editing()) {<rc-field [label]="'platform.field.code' | t" [hint]="'platform.field.codeHint' | t" [error]="state.error('code')" [required]="true"><input rcInput formControlName="code" autocomplete="off" autocapitalize="none" /></rc-field>}
        <rc-field [label]="'platform.sites.name' | t" [error]="state.error('name')" [required]="true"><input rcInput formControlName="name" maxlength="80" autocomplete="off" /></rc-field>
        <rc-field [label]="'platform.sites.description' | t" [error]="state.error('description')"><textarea rcInput rows="2" maxlength="300" formControlName="description"></textarea></rc-field>
        <div class="rc-fields">
          <rc-field [label]="'platform.sites.design' | t"><select rcInput formControlName="design">@for (d of designs; track d) {<option [value]="d">{{ designLabel[d] | t }}</option>}</select></rc-field>
          @if (form.controls.design.value !== 'simple') {<rc-field [label]="'platform.sites.look' | t"><select rcInput formControlName="look">@for (l of looks; track l) {<option [value]="l">{{ lookLabel[l] | t }}</option>}</select></rc-field>}
          <rc-field [label]="'platform.field.categories' | t"><select rcInput formControlName="category"><option value="">{{ 'platform.sites.everyKind' | t }}</option>@if (reference.hasValue()) {@for (c of reference.value().categories; track c.code) {<option [value]="c.code">{{ c.name }}</option>}}</select></rc-field>
          <rc-field [label]="'platform.kinds.position' | t" [hint]="'platform.sites.positionHint' | t" [error]="state.error('position')"><input rcInput type="number" min="0" max="1000" formControlName="position" /></rc-field>
        </div>
        <h3>{{ 'platform.sites.words' | t }}</h3><p class="rc-muted">{{ 'platform.sites.wordsText' | t }}</p>
        <rc-site-words [words]="form.controls.content" [design]="form.controls.design.value" />
        <label class="rc-check"><input type="checkbox" formControlName="isActive" />{{ 'platform.sites.offered' | t }}</label>
        <div class="rc-row"><button type="button" class="rc-btn" (click)="writing.set(false)">{{ 'platform.cancel' | t }}</button>
        <button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'platform.save' | t }}</button></div>
      </form>
    }
  `,
  styles: `
    ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr)); gap: var(--rc-space-4); margin: var(--rc-space-4) 0 0; padding: 0; list-style: none; } li { display: grid; align-content: start; gap: var(--rc-space-4); overflow: hidden; } h2 { font-size: var(--rc-text-lg); }
    img { inline-size: 100%; block-size: auto; aspect-ratio: 8 / 5; object-fit: cover; border: 1px solid var(--rc-border); border-radius: var(--rc-radius); background: var(--rc-surface-sunken); } .preview { max-inline-size: 20rem; }
  `,
})
export default class SiteTemplatesPage {
  protected readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly picture = sitePicture;
  protected readonly designs = SITE_DESIGNS;
  protected readonly looks = SITE_LOOKS;
  protected readonly designLabel = DESIGN_LABEL;
  protected readonly lookLabel = LOOK_LABEL;
  protected readonly templates = resource({ loader: () => this.api.siteTemplates() });
  protected readonly reference = resource({ loader: () => this.api.reference() });
  protected kind = (code: string | null) => (code && this.reference.hasValue() ? this.reference.value().categories.find((c) => c.code === code)?.name : '') ?? '';
  protected readonly editing = signal<SiteTemplate | null>(null);
  /** The form is a page of its own: too long for a dialog. */
  protected readonly writing = signal(false);
  protected readonly form = inject(NonNullableFormBuilder).group({
    code: ['', [Validators.required, Validators.pattern(/^[a-z_]{2,40}$/)]], name: ['', [Validators.required, Validators.minLength(2)]], description: [''], design: ['smile' as SiteDesign], look: ['pearl' as SiteLook], category: [''],
    position: [50, [Validators.required, Validators.min(0), Validators.max(1000)]], content: siteWordsForm(), isActive: [true],
  });
  protected readonly state = new FormState(this.form);

  /** A copy starts with everything of the other one except its code and name. */
  protected edit(s: SiteTemplate | null, copy = false): void {
    this.editing.set(copy ? null : s);
    this.form.reset(s ? { ...s, code: copy ? '' : s.code, name: copy ? '' : s.name, category: s.category ?? '' } : undefined);
    this.state.reset();
    this.writing.set(true);
    scrollTo(0, 0);
  }
  protected async save(): Promise<void> {
    const { code, category, ...rest } = this.form.getRawValue();
    if ((await this.state.submit(() => this.api.saveSiteTemplate(this.editing(), code, { ...rest, category: category || null, content: siteWords(this.form.controls.content) }))) === undefined) return;
    this.writing.set(false);
    this.toasts.success(this.i18n.t('platform.saved'));
    this.templates.reload();
  }
}
