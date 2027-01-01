import { ChangeDetectionStrategy, Component, computed, type ElementRef, inject, signal, viewChild } from '@angular/core';
import type { SiteWork } from '@rivecore/contracts';
import { Icon } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { PortalStore } from '../portal.store';

type Kind = 'all' | 'photos' | 'videos';
const KINDS: { kind: Kind; label: string }[] = [{ kind: 'all', label: 'portal.site.workAll' }, { kind: 'photos', label: 'portal.site.workPhotos' }, { kind: 'videos', label: 'portal.site.workVideos' }];

/** "Our work": the clinic's own photos and videos, on both designs (docs 5.11). A tap opens one large; there it goes on with a swipe or the arrow keys. */
@Component({
  selector: 'rc-site-work',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.clinic(); as c) {
      <section aria-labelledby="work-title">
        <div class="top"><div><p class="over">{{ 'portal.site.workOver' | t }}</p><h2 id="work-title">{{ c.site.texts.workTitle || ('portal.site.work' | t) }}</h2><p class="lead">{{ c.site.texts.workText || ('portal.site.workText' | t) }}</p></div>
          @if (both()) {<div class="kinds" role="group" [attr.aria-label]="'portal.site.workKinds' | t">@for (k of kinds; track k.kind) {<button type="button" [attr.aria-pressed]="kind() === k.kind" (click)="kind.set(k.kind)">{{ k.label | t }}</button>}</div>}</div>
        <ul [class.many]="shown().length > 4" [class.one]="shown().length === 1">
          @for (w of shown(); track w.id) {
            <li><button type="button" class="tile" [attr.aria-label]="(w.video ? 'portal.site.playVideo' : 'portal.site.seePhoto') | t: { name: name(w) }" (click)="open(w)">
              @if (!w.video) {<img [src]="store.picture(w.id)" alt="" loading="lazy" />} @else if (w.poster) {<img [src]="store.picture(w.poster)" alt="" loading="lazy" />}
              @if (w.video) {<span class="play"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.500v13l11-6.500Z" /></svg></span>}
              @if (c.site.alts[w.id]; as a) {<span class="what">{{ a }}</span>}</button></li>
          }
        </ul>
        @if (shown().length < fits().length) {<button type="button" class="rc-btn more" (click)="all.set(true)">{{ 'portal.site.workMore' | t: { n: fits().length } }}</button>}
      </section>
      <!-- The dialog has its own buttons, and Escape. A tap beside the picture, a swipe and the arrow keys only add to them. -->
      <!-- eslint-disable-next-line @angular-eslint/template/interactive-supports-focus -->
      <dialog #viewer [attr.aria-label]="'portal.site.viewer' | t" (close)="at.set(null)" (click)="outside($event)" (keydown.arrowleft)="step(-1, $event)" (keydown.arrowright)="step(1, $event)" (touchstart)="from = $event.touches[0].clientX" (touchend)="swipe($event)">
        @if (now(); as w) {
          <div class="stage">@if (w.video) {<video #film [src]="store.picture(w.id)" [poster]="w.poster ? store.picture(w.poster) : ''" [attr.aria-label]="name(w)" controls autoplay playsinline preload="metadata"></video>} @else {<img [src]="store.picture(w.id)" [alt]="name(w)" />}</div>
          <div class="below"><p aria-live="polite"><strong>{{ name(w) }}</strong><small>{{ 'portal.site.position' | t: { n: (at() ?? 0) + 1, all: fits().length } }}</small></p>
            @if (fits().length > 1) {<button type="button" class="back" [attr.aria-label]="'portal.site.workBack' | t" (click)="step(-1)"><rc-icon name="chevron" /></button><button type="button" class="next" [attr.aria-label]="'portal.site.workNext' | t" (click)="step(1)"><rc-icon name="chevron" /></button>}
            <button type="button" [attr.aria-label]="'portal.site.close' | t" (click)="viewer.close()"><rc-icon name="close" /></button></div>
        }
      </dialog>
    }
  `,
  styleUrl: './work.scss',
})
export class SiteWorkView {
  protected readonly store = inject(PortalStore);
  private readonly i18n = inject(I18n);
  protected readonly kinds = KINDS;
  protected readonly kind = signal<Kind>('all');
  protected readonly all = signal(false);
  private readonly items = computed(() => this.store.clinic()?.site.work ?? []);
  protected readonly both = computed(() => this.items().some((w) => w.video) && this.items().some((w) => !w.video));
  protected readonly fits = computed(() => this.items().filter((w) => this.kind() === 'all' || w.video === (this.kind() === 'videos')));
  /** As many as fill whole rows; the rest after a tap. */
  protected readonly shown = computed(() => { const all = this.fits(), n = all.length; return this.all() || n < 6 ? all : all.slice(0, n < 9 ? 5 : 9); });
  protected readonly at = signal<number | null>(null);
  protected readonly now = computed(() => { const at = this.at(); return at === null ? undefined : this.fits()[at]; });
  private readonly viewer = viewChild<ElementRef<HTMLDialogElement>>('viewer');
  protected from = 0;

  protected name(w: SiteWork): string {
    return this.store.clinic()?.site.alts[w.id] || this.i18n.t(w.video ? 'portal.site.video' : 'portal.site.photo', { n: this.items().filter((x) => x.video === w.video).indexOf(w) + 1 });
  }
  protected open(w: SiteWork): void {
    this.at.set(this.fits().indexOf(w));
    this.viewer()?.nativeElement.showModal();
  }
  /** Round and round. In a video the arrow keys belong to its own controls. */
  protected step(way: 1 | -1, event?: Event): void {
    if (event?.target instanceof HTMLVideoElement) return;
    const n = this.fits().length;
    this.at.update((at) => (at === null ? at : (at + way + n) % n));
  }
  protected swipe(e: TouchEvent): void {
    const way = e.changedTouches[0].clientX - this.from;
    if (Math.abs(way) > 60 && !(e.target instanceof HTMLVideoElement)) this.step(way < 0 ? 1 : -1);
  }
  protected outside(e: Event): void { if (e.target === this.viewer()?.nativeElement || (e.target as HTMLElement).classList.contains('stage')) this.viewer()?.nativeElement.close(); }
}
