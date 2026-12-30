import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { RxColor } from '@rivecore/contracts';
import { Alert, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { drawCode, drawPoster, paperWords, pdfOf, type Poster, saveFile } from '@rivecore/web-paper';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { PatientApi } from '../patient-api';
import { ColorChoice } from './color-choice';

/** A poster for the clinic's wall: patients scan its code and are on the website (docs 5.13). */
@Component({
  selector: 'rc-poster-page',
  imports: [Alert, ColorChoice, Field, Icon, InputDirective, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="screen"><h1 class="rc-page-title">{{ 'staff.poster.title' | t }}</h1><p class="rc-muted">{{ 'staff.poster.text' | t }}</p>
      <rc-load-state [of]="page" /></div>
    @if (page.hasValue()) {
      <div class="screen rc-stack">
        @if (!page.value().open) {<rc-alert kind="warning">{{ 'staff.poster.closed' | t }}&ngsp;<a routerLink="/settings/portal">{{ 'staff.portal.title' | t }}</a></rc-alert>}
        @if (local) {<rc-alert kind="warning">{{ 'staff.poster.local' | t }}</rc-alert>}
        @if (failed()) {<rc-alert>{{ 'staff.poster.failed' | t }}</rc-alert>}
      </div>
      <div class="sides">
        <div class="screen rc-stack">
          <section class="rc-card rc-stack" [attr.aria-label]="'staff.poster.words' | t">
            <rc-field [label]="'staff.poster.headline' | t"><input rcInput maxlength="60" [value]="headline()" (input)="headline.set($any($event.target).value)" /></rc-field>
            <rc-field [label]="'staff.poster.below' | t" [hint]="'staff.poster.belowHint' | t"><input rcInput maxlength="120" [value]="below()" (input)="below.set($any($event.target).value)" /></rc-field>
          </section>
          <rc-color-choice [value]="color()" (chosen)="color.set($event)" />
          <p>{{ 'staff.poster.opens' | t }} <a [href]="address" target="_blank" rel="noopener">{{ address }}</a></p>
          <div class="rc-row"><button type="button" class="rc-btn rc-btn-primary" [disabled]="!picture()" (click)="savePoster()"><rc-icon name="download" />{{ 'staff.poster.download' | t }}</button>
            <button type="button" class="rc-btn" [disabled]="!picture()" (click)="print()">{{ 'staff.frame.print' | t }}</button>
            <button type="button" class="rc-btn" (click)="saveCode()"><rc-icon name="image" />{{ 'staff.poster.codeOnly' | t }}</button></div>
          <p class="rc-muted">{{ 'staff.poster.tip' | t }}</p>
        </div>
        <div class="now">@if (picture(); as src) {<img [src]="src" [alt]="'staff.poster.alt' | t: { address }" />} @else if (!failed()) {<span class="rc-skeleton"></span>}</div>
      </div>
    }
  `,
  styles: `
    :host { display: block; } p { margin: 0; } a { overflow-wrap: anywhere; } .screen + .screen:not(:empty) { margin-block-start: var(--rc-space-4); }
    .sides { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); align-items: start; gap: var(--rc-space-6); margin-block-start: var(--rc-space-4); }
    .now { max-inline-size: 30rem; } .now img, .rc-skeleton { display: block; inline-size: 100%; aspect-ratio: 595 / 842; border-radius: 6px; box-shadow: var(--rc-shadow-2); }
    @media (max-width: 900px) { .sides { grid-template-columns: minmax(0, 1fr); } }
    @media print { @page { size: A4; margin: 0; } .screen { display: none; } .sides { display: block; margin: 0; } .now { max-inline-size: none; } .now img { inline-size: 210mm; block-size: 296.6mm; border-radius: 0; box-shadow: none; } }
  `,
})
export default class PosterPage {
  private readonly api = inject(ClinicApi);
  private readonly files = inject(PatientApi);
  private readonly store = inject(ClinicStore);
  private readonly i18n = inject(I18n);
  protected readonly address = `${location.origin}/c/${this.store.clinic()?.slug ?? ''}`;
  /** A phone cannot open an address that only this computer knows. */
  protected readonly local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  protected readonly headline = signal(this.i18n.t('staff.poster.headlineStart'));
  protected readonly below = signal(this.i18n.t('staff.poster.belowStart'));
  protected readonly color = signal<RxColor>('teal');
  protected readonly picture = signal<string | null>(null);
  protected readonly failed = signal(false);
  protected readonly page = resource({
    loader: async () => {
      const [settings, logo] = await Promise.all([this.api.settings(), this.files.file('logo').catch(() => null)]);
      this.color.set(settings.paper.color); // the same as on prescriptions, until another is tapped
      return { open: settings.portal.open, logo };
    },
  });
  private readonly poster = computed((): Poster | null => this.page.hasValue() ? {
    color: this.color(), clinic: this.store.name() ?? '', logo: this.page.value().logo, headline: this.headline().trim(), text: this.below().trim(), address: this.address,
    steps: [this.i18n.t('staff.poster.step1'), this.i18n.t('staff.poster.step2'), this.i18n.t('staff.poster.step3')],
  } : null);
  private drawn: HTMLCanvasElement | null = null;

  constructor() {
    this.i18n.add(paperWords);
    let turn = 0;
    effect(() => {
      const poster = this.poster(), mine = ++turn;
      if (!poster) return;
      drawPoster(poster).then((canvas) => {
        if (mine !== turn) return;
        this.drawn = canvas;
        this.picture.set(canvas.toDataURL('image/jpeg', 0.92));
        this.failed.set(false);
      }).catch(() => mine === turn && this.failed.set(true));
    });
    inject(DestroyRef).onDestroy(() => (turn = -1));
  }
  private readonly name = (kind: string) => `${kind}-${this.store.clinic()?.slug ?? ''}`;
  protected async savePoster(): Promise<void> {
    if (this.drawn) saveFile(await pdfOf([this.drawn], this.i18n.t('staff.poster.title')), `${this.name('poster')}.pdf`);
  }
  protected async saveCode(): Promise<void> {
    (await drawCode(this.address)).toBlob((b) => b && saveFile(b, `${this.name('qr')}.png`));
  }
  protected print = () => window.print();
}
