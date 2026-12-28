import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { SITE_TEXTS, type SiteDesign, type SiteLook, type SiteText } from '@rivecore/contracts';
import { TranslatePipe } from '@rivecore/web-core';
import { Field, InputDirective } from './field';

type Words = Partial<Record<SiteText, string>>;

export const LOOK_LABEL: Record<SiteLook, string> = { pearl: 'app.site.pearl', midnight: 'app.site.midnight', mint: 'app.site.mint', rose: 'app.site.rose' };
export const DESIGN_LABEL: Record<SiteDesign, string> = { smile: 'app.site.smile', simple: 'app.site.simple' };
/** A small picture of a website; made by tools/models/make-previews.mjs. The simple design has the clinic's own colours. */
export const sitePicture = (design: SiteDesign, look: SiteLook) => `/c/site/preview-${design === 'simple' ? 'simple' : look}.webp`;

/** The words of a website, each in a field; empty ones are sent as null. */
export const siteWordsForm = () => new FormGroup(Object.fromEntries(Object.keys(SITE_TEXTS).map((k) => [k, new FormControl('', { nonNullable: true })])) as Record<SiteText, FormControl<string>>);
export const siteWords = (form: ReturnType<typeof siteWordsForm>) => Object.fromEntries(Object.entries(form.getRawValue()).map(([k, v]) => [k, v.trim() || null])) as Record<SiteText, string | null>;

const FIELDS: { key: SiteText; label: string }[] = [
  { key: 'headline', label: 'app.site.headline' }, { key: 'intro', label: 'app.site.intro' }, { key: 'techTitle', label: 'app.site.techTitle' }, { key: 'techText', label: 'app.site.techText' },
  { key: 'smileTitle', label: 'app.site.smileTitle' }, { key: 'smileText', label: 'app.site.smileText' }, { key: 'closing', label: 'app.site.closing' },
];

/**
 * Fields for the words of a website. `instead` shows in grey what stands there when a field stays empty.
 *   <rc-site-words [words]="form.controls.texts" [design]="'smile'" [instead]="template.content" />   with siteWordsForm()
 */
@Component({
  selector: 'rc-site-words',
  imports: [Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (f of fields(); track f.key) {
      <rc-field [label]="f.label | t" [hint]="'app.site.length' | t: { n: limit[f.key] }">
        @if (limit[f.key] > 100) {<textarea rcInput rows="2" [maxlength]="limit[f.key]" [formControl]="words().controls[f.key]" [placeholder]="instead()[f.key] ?? ''"></textarea>}
        @else {<input rcInput autocomplete="off" [maxlength]="limit[f.key]" [formControl]="words().controls[f.key]" [placeholder]="instead()[f.key] ?? ''" />}
      </rc-field>
    }
  `,
  styles: `:host { display: grid; gap: var(--rc-space-4); }`,
})
export class SiteWords {
  readonly words = input.required<ReturnType<typeof siteWordsForm>>();
  readonly design = input.required<SiteDesign>();
  readonly instead = input<Words>({});
  protected readonly limit = SITE_TEXTS;
  /** The simple page has only the first two. */
  protected readonly fields = computed(() => (this.design() === 'simple' ? FIELDS.slice(0, 2) : FIELDS));
}
