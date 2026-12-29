import { ChangeDetectionStrategy, Component, computed, inject, resource, signal } from '@angular/core';
import { FormGroup } from '@angular/forms';
import { RX_COLORS_LIST, RX_DESIGNS, type RxColor, type RxDesign, type RxPaperSettings } from '@rivecore/contracts';
import { formatMoney } from '@rivecore/domain';
import { Alert, LoadState } from '@rivecore/ui';
import { FormState, I18n, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { paperWords, RX_COLORS, RxPicture, sampleRx } from '@rivecore/web-paper';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { PatientApi } from '../patient-api';
import { injectNotices } from './shared';

const DESIGN: Record<RxDesign, string> = { classic: 'staff.rxDesign.classic', wave: 'staff.rxDesign.wave', column: 'staff.rxDesign.column', ribbon: 'staff.rxDesign.ribbon', elegant: 'staff.rxDesign.elegant', fresh: 'staff.rxDesign.fresh' };
const COLOR: Record<RxColor, string> = { teal: 'staff.rxDesign.teal', ocean: 'staff.rxDesign.ocean', violet: 'staff.rxDesign.violet', rose: 'staff.rxDesign.rose', forest: 'staff.rxDesign.forest', gold: 'staff.rxDesign.gold' };

/** How prescriptions look on paper, for the clinic and its patients (docs 5.6). The pictures are drawn like the real ones. */
@Component({
  selector: 'rc-rx-design-page',
  imports: [Alert, LoadState, RxPicture, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'staff.rxDesign.title' | t }}</h1><p class="rc-muted">{{ 'staff.rxDesign.text' | t }}</p>
    <rc-load-state [of]="page" />
    @if (value(); as v) {
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      <div class="sides"><div class="rc-stack">
        <fieldset class="rc-card"><legend>{{ 'staff.rxDesign.design' | t }}</legend><div class="designs">
          @for (d of designs(); track d.id) {<label class="choice"><input type="radio" name="design" [value]="d.id" [checked]="d.id === v.design" (change)="set({ design: d.id })" /><rc-rx-picture [paper]="d.paper" [dots]="44" /><strong>{{ label[d.id] | t }}</strong></label>}</div></fieldset>
        <fieldset class="rc-card"><legend>{{ 'staff.rxDesign.color' | t }}</legend><div class="colors">
          @for (c of colors; track c) {<label class="color"><input type="radio" name="color" [value]="c" [checked]="c === v.color" (change)="set({ color: c })" /><span [style.background]="'linear-gradient(135deg, ' + tone[c].glow + ', ' + tone[c].main + ' 45%, ' + tone[c].deep + ')'"></span>{{ colorLabel[c] | t }}</label>}</div></fieldset>
        @if (dental()) {
          <fieldset class="rc-card"><legend>{{ 'staff.rxDesign.also' | t }}</legend>
            <label class="rc-check"><input type="checkbox" [checked]="v.teeth" (change)="set({ teeth: !v.teeth })" />{{ 'staff.rxDesign.teeth' | t }}</label>
            <label class="rc-check"><input type="checkbox" [checked]="v.plan" (change)="set({ plan: !v.plan })" />{{ 'staff.rxDesign.plan' | t }}</label>
            <label class="rc-check"><input type="checkbox" [disabled]="!v.plan" [checked]="v.plan && v.prices" (change)="set({ prices: !v.prices })" />{{ 'staff.rxDesign.prices' | t }}</label>
            <p class="rc-muted">{{ 'staff.rxDesign.alsoText' | t }}</p></fieldset>
        }
        <div><button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()" (click)="save()">{{ 'staff.save' | t }}</button></div></div>
        <section class="now" [attr.aria-label]="'staff.rxDesign.preview' | t"><p class="rc-muted">{{ 'staff.rxDesign.preview' | t }}</p>@if (preview(); as p) {<rc-rx-picture [paper]="p" [dots]="130" [all]="true" />}</section></div>
    }
  `,
  styles: `
    :host { display: block; } .sides { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); align-items: start; gap: var(--rc-space-6); margin-block-start: var(--rc-space-4); } .now { position: sticky; inset-block-start: calc(var(--rc-top, 0px) + var(--rc-space-4)); } .now p { margin-block-end: var(--rc-space-2); }
    fieldset { min-inline-size: 0; margin: 0; border: 1px solid var(--rc-border); } legend { float: inline-start; inline-size: 100%; margin-block-end: var(--rc-space-3); padding: 0; font-weight: 600; } legend + * { clear: both; }
    .designs { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(45%, 9rem), 1fr)); gap: var(--rc-space-4); } .choice { position: relative; display: grid; gap: var(--rc-space-2); padding: var(--rc-space-2); border: 2px solid var(--rc-border); border-radius: var(--rc-radius-card); text-align: center; cursor: pointer; } .choice:hover { border-color: var(--rc-border-strong); } .choice:has(:checked) { border-color: var(--rc-brand); box-shadow: 0 0 0 2px var(--rc-brand); }
    .choice input { position: absolute; z-index: 1; inset: var(--rc-space-3) var(--rc-space-3) auto auto; inline-size: 24px; block-size: 24px; margin: 0; accent-color: var(--rc-brand); } .choice:has(:focus-visible), .color:has(:focus-visible) { outline: 3px solid var(--rc-brand); outline-offset: 3px; }
    .colors { display: flex; flex-wrap: wrap; gap: var(--rc-space-2) var(--rc-space-3); } .color { display: flex; align-items: center; gap: var(--rc-space-2); min-block-size: var(--rc-target); padding-inline: var(--rc-space-2) var(--rc-space-3); border: 2px solid var(--rc-border); border-radius: var(--rc-radius-pill); cursor: pointer; } .color:has(:checked) { border-color: var(--rc-brand); font-weight: 600; } .color input { position: absolute; opacity: 0; } .color span { inline-size: 26px; block-size: 26px; border-radius: 50%; }
    @media (max-width: 1100px) { .sides { grid-template-columns: minmax(0, 1fr); } .now { position: static; max-inline-size: 34rem; } }
  `,
})
export default class RxDesignPage {
  private readonly api = inject(ClinicApi);
  private readonly files = inject(PatientApi);
  private readonly store = inject(ClinicStore);
  private readonly i18n = inject(I18n);
  private readonly notices = injectNotices();
  protected readonly label = DESIGN;
  protected readonly colorLabel = COLOR;
  protected readonly tone = RX_COLORS;
  protected readonly colors = RX_COLORS_LIST;
  protected readonly dental = computed(() => this.store.has('dental'));
  protected readonly value = signal<RxPaperSettings | null>(null);
  private readonly dirty = signal(false);
  protected readonly state = new FormState(new FormGroup({}));
  protected readonly page = resource({
    loader: async () => {
      const [settings, logo] = await Promise.all([this.api.settings(), this.files.file('logo').catch(() => null)]);
      this.value.set(settings.paper);
      this.dirty.set(false);
      return { settings, logo };
    },
  });
  private sample(paper: RxPaperSettings) {
    const c = this.store.clinic(), { settings, logo } = this.page.value()!;
    return sampleRx(this.i18n, paper, { name: c?.name ?? '', legalName: settings.profile.legalName, logo, dental: this.dental(), money: (a) => formatMoney(a, c?.currency ?? 'USD', c?.locale) });
  }
  protected readonly preview = computed(() => { const v = this.value(); return v && this.page.hasValue() ? this.sample(v) : null; });
  protected readonly designs = computed(() => { const v = this.value(); return v && this.page.hasValue() ? RX_DESIGNS.map((id) => ({ id, paper: this.sample({ ...v, design: id }) })) : []; });

  constructor() {
    this.i18n.add(paperWords);
    protectUnsaved(() => this.dirty());
  }
  protected set(part: Partial<RxPaperSettings>): void {
    this.value.update((v) => v && { ...v, ...part });
    this.dirty.set(true);
  }
  protected async save(): Promise<void> {
    if (!(await this.state.submit(() => this.api.saveSettings('paper', this.page.value()!.settings.version, this.value()!)))) return;
    this.dirty.set(false);
    this.notices.saved();
    this.page.reload();
  }
}
