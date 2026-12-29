import { ChangeDetectionStrategy, Component, computed, effect, inject, resource } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { SITE_LOOKS, type SiteLook } from '@rivecore/contracts';
import { Alert, Icon, LoadState, LOOK_LABEL, sitePicture, SiteWords, siteWords, siteWordsForm, TabPage, TabPages } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { injectNotices, refill } from './shared';

/** The clinic's website (docs 5.11): a template of the platform, its colours, and the clinic's own words over it. */
@Component({
  selector: 'rc-website-page',
  imports: [Alert, Icon, LoadState, ReactiveFormsModule, RouterLink, SiteWords, TabPage, TabPages, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.website.title' | t }}</h1>
      @if (page.hasValue() && page.value().settings.portal.open) {<a class="rc-btn" [href]="address()" target="_blank" rel="noopener"><rc-icon name="globe" />{{ 'staff.website.see' | t }}</a>}</div>
    <p class="rc-muted">{{ 'staff.website.text' | t }}</p>
    <rc-load-state [of]="page" />
    @if (page.hasValue()) {
      @let p = page.value();
      @if (!p.settings.portal.open) {<rc-alert kind="info">{{ 'staff.website.closed' | t }}&ngsp;<a routerLink="/settings/portal">{{ 'staff.portal.title' | t }}</a></rc-alert>}
      <form class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-tabs [label]="'staff.website.title' | t">
        <rc-tab-page key="design" [label]="'staff.website.partDesign' | t">
        <fieldset class="rc-card"><legend>{{ 'staff.website.template' | t }}</legend>
          <div class="choices">
            @for (t of p.site.templates; track t.code) {
              <label class="choice"><input type="radio" name="template" formControlName="template" [value]="t.code" (change)="form.controls.look.setValue('')" />
                <img [src]="picture(t.design, t.look)" alt="" width="480" height="300" loading="lazy" /><span><strong>{{ t.name }}</strong><small>{{ t.description }}</small></span></label>
            }
          </div>
        </fieldset>
        @if (chosen(); as t) {
          <div class="rc-card rc-stack">
            @if (t.design !== 'simple') {
              <fieldset class="looks"><legend>{{ 'staff.website.look' | t }}</legend>
                <label class="rc-check"><input type="radio" name="look" formControlName="look" value="" />{{ 'staff.website.asTemplate' | t: { look: lookLabel[t.look] | t } }}</label>
                @for (l of looks; track l) {@if (l !== t.look) {<label class="rc-check"><input type="radio" name="look" formControlName="look" [value]="l" />{{ lookLabel[l] | t }}</label>}}
              </fieldset>
            }
            <label class="rc-check"><input type="checkbox" formControlName="team" />{{ 'staff.website.team' | t }}</label>
            <p class="rc-muted">{{ 'staff.website.from' | t }}&ngsp;<a routerLink="/settings/services">{{ 'staff.services.title' | t }}</a>, <a routerLink="/settings/staff">{{ 'staff.people.title' | t }}</a>, <a routerLink="/settings/branches">{{ 'staff.branches.title' | t }}</a>, <a routerLink="/settings/clinic">{{ 'staff.clinic.title' | t }}</a></p>
          </div>
        }
        </rc-tab-page>
        @if (chosen(); as t) {
          <rc-tab-page key="words" [label]="'staff.website.words' | t"><section class="rc-card rc-stack" aria-labelledby="w-words"><h2 id="w-words">{{ 'staff.website.words' | t }}</h2>
            <p class="rc-muted">{{ 'staff.website.wordsText' | t }}</p>
            <rc-site-words [words]="form.controls.texts" [design]="t.design" [instead]="t.content" /></section></rc-tab-page>
        }
        </rc-tabs>
        <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button></div>
      </form>
    }
  `,
  styles: `
    :host { display: block; max-inline-size: 64rem; } fieldset { margin: 0; border: 0; } fieldset.rc-card { border: 1px solid var(--rc-border); } legend { padding: 0; font-weight: 600; } fieldset.rc-card legend { float: inline-start; inline-size: 100%; margin-block-end: var(--rc-space-3); }
    .choices { clear: both; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr)); gap: var(--rc-space-4); }
    .choice { position: relative; display: grid; align-content: start; overflow: hidden; border: 2px solid var(--rc-border); border-radius: var(--rc-radius-card); cursor: pointer; } .choice:hover { border-color: var(--rc-border-strong); } .choice:has(:checked) { border-color: var(--rc-brand); box-shadow: 0 0 0 2px var(--rc-brand); } .choice:has(:focus-visible) { outline: 3px solid var(--rc-brand); outline-offset: 4px; }
    .choice input { position: absolute; inset: var(--rc-space-3) var(--rc-space-3) auto auto; inline-size: 24px; block-size: 24px; margin: 0; accent-color: var(--rc-brand); } .choice img { inline-size: 100%; block-size: auto; aspect-ratio: 8 / 5; object-fit: cover; background: var(--rc-surface-sunken); } .choice span { display: grid; gap: var(--rc-space-1); padding: var(--rc-space-3); } small { color: var(--rc-text-muted); font-size: var(--rc-text-sm); }
    .looks { display: flex; flex-wrap: wrap; gap: 0 var(--rc-space-6); padding: 0; } .looks legend { margin-block-end: var(--rc-space-1); }
  `,
})
export default class WebsitePage {
  private readonly api = inject(ClinicApi);
  private readonly store = inject(ClinicStore);
  private readonly notices = injectNotices();
  protected readonly picture = sitePicture;
  protected readonly looks = SITE_LOOKS;
  protected readonly lookLabel = LOOK_LABEL;
  protected readonly address = computed(() => `/c/${this.store.clinic()?.slug ?? ''}`);
  protected readonly page = resource({
    loader: async () => {
      const [settings, site] = await Promise.all([this.api.settings(), this.api.siteTemplates()]);
      return { settings, site };
    },
  });
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({ template: [''], look: ['' as SiteLook | ''], team: [true], texts: siteWordsForm() });
  protected readonly state = new FormState(this.form);
  private readonly template = toSignal(this.form.controls.template.valueChanges, { initialValue: '' });
  protected readonly chosen = computed(() => (this.page.hasValue() ? this.page.value().site.templates.find((t) => t.code === this.template()) : undefined));

  constructor() {
    protectUnsaved(() => this.form.dirty);
    effect(() => {
      if (!this.page.hasValue()) return;
      const { settings, site } = this.page.value();
      refill(this.form, { template: site.current ?? '', look: settings.site.look ?? '', team: settings.site.team, texts: { ...Object.fromEntries(Object.keys(this.form.controls.texts.controls).map((k) => [k, ''])), ...settings.site.texts } });
    });
  }
  protected async save(): Promise<void> {
    const { settings, site } = this.page.value()!, { template, look, team, texts } = this.form.controls;
    // Not touched: the clinic goes on with what the platform gives its kind of clinic.
    const code = template.value === site.current ? settings.site.template : template.value;
    if (!(await this.state.submit(() => this.api.saveSettings('site', settings.version, { template: code, look: look.value || null, team: team.value, texts: siteWords(texts) })))) return;
    this.notices.saved();
    this.page.reload();
  }
}
