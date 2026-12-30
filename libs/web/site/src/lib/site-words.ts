import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { SITE_TEXTS, type SiteDesign, type SiteLook, type SiteText } from '@rivecore/contracts';
import { Field, InputDirective } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import en from '../en.json';

export const LOOK_LABEL: Record<SiteLook, string> = { pearl: 'site.pearl', midnight: 'site.midnight', mint: 'site.mint', rose: 'site.rose' };
export const DESIGN_LABEL: Record<SiteDesign, string> = { smile: 'site.smile', simple: 'site.simple' };
/** A small picture of a website; made by tools/models/make-previews.mjs. The simple design has the clinic's own colours. */
export const sitePicture = (design: SiteDesign, look: SiteLook) => `/c/site/preview-${design === 'simple' ? 'simple' : look}.webp`;

/** The words of a website, each in a field; empty ones are sent as null. */
export const siteWordsForm = () => new FormGroup(Object.fromEntries(Object.keys(SITE_TEXTS).map((k) => [k, new FormControl('', { nonNullable: true })])) as Record<SiteText, FormControl<string>>);
export const siteWords = (form: ReturnType<typeof siteWordsForm>) => Object.fromEntries(Object.entries(form.getRawValue()).map(([k, v]) => [k, v.trim() || null])) as Record<SiteText, string | null>;

export const TEXT_LABEL: Record<SiteText, string> = {
  headline: 'site.headline', intro: 'site.intro', treatmentsTitle: 'site.treatmentsTitle', techTitle: 'site.techTitle', techText: 'site.techText', smileTitle: 'site.smileTitle', smileText: 'site.smileText',
  promise1Title: 'site.promise1Title', promise1Text: 'site.promise1Text', promise2Title: 'site.promise2Title', promise2Text: 'site.promise2Text', promise3Title: 'site.promise3Title', promise3Text: 'site.promise3Text',
  workTitle: 'site.workTitle', workText: 'site.workText', aboutTitle: 'site.aboutTitle', aboutText: 'site.aboutText', teamTitle: 'site.teamTitle', contactTitle: 'site.contactTitle', contactText: 'site.contactText', closing: 'site.closing', closingText: 'site.closingText',
};
const SIMPLE: SiteText[] = ['headline', 'intro', 'treatmentsTitle', 'workTitle', 'workText', 'aboutTitle', 'aboutText', 'teamTitle', 'contactTitle'];
/** Adds the texts of this library. A page that uses its labels without its components calls it too; in a constructor. */
export const useSiteTexts = () => inject(I18n).add(en);

/** Fields for the words of a template: `<rc-site-words [words]="form.controls.content" [design]="'smile'" />` with siteWordsForm(). */
@Component({
  selector: 'rc-site-words',
  imports: [Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (key of fields(); track key) {
      <rc-field [label]="label[key] | t" [hint]="'site.length' | t: { n: limit[key] }">
        @if (limit[key] > 100) {<textarea rcInput rows="2" [maxlength]="limit[key]" [formControl]="words().controls[key]"></textarea>}
        @else {<input rcInput autocomplete="off" [maxlength]="limit[key]" [formControl]="words().controls[key]" />}
      </rc-field>
    }
  `,
  styles: `:host { display: grid; gap: var(--rc-space-4); }`,
})
export class SiteWords {
  readonly words = input.required<ReturnType<typeof siteWordsForm>>();
  readonly design = input.required<SiteDesign>();
  protected readonly limit = SITE_TEXTS;
  protected readonly label = TEXT_LABEL;
  protected readonly fields = computed(() => (this.design() === 'simple' ? SIMPLE : (Object.keys(SITE_TEXTS) as SiteText[])));
  constructor() { useSiteTexts(); }
}
