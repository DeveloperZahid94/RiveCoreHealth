import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, type ElementRef, inject, Injector, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, ModeButton } from '@rivecore/ui';
import { I18n, PatientAuth, TranslatePipe } from '@rivecore/web-core';
import { initials, mapLink, MoneyPipe, openNow } from '../portal-text';
import { PortalStore, sitePartsOf } from '../portal.store';
import { SiteAbout } from './about';
import { SiteBlockView } from './block';
import { FindUs } from './find-us';
import { Motion } from './motion';
import { SiteReviews } from './reviews';
import { SceneView } from './scene';
import { SiteWorkView } from './work';

/** A picture that fits the name of a treatment; the others take turns. */
const PICTURES: [RegExp, string][] = [
  [/implant|bridge|prosth/i, 'implant'], [/whiten|cosmetic|veneer|aesthetic|bleach|smile/i, 'smile'], [/root|canal|endo|filling|decay|x-?ray|restor|composite/i, 'open'],
  [/clean|scal|polish|hygien|prevent|gum|seal/i, 'pair'], [/crown|extract|wisdom|remov|dent|tooth|teeth|ortho|brace|align/i, 'tooth'],
];
const TURNS = ['tooth', 'open', 'pair', 'implant'];

/** The website "Smile" (docs 5.11): a dental clinic's public page with 3D scenes. Everything it says about the clinic comes from the clinic's own data. */
@Component({
  selector: 'rc-smile-page',
  imports: [FindUs, Icon, ModeButton, MoneyPipe, RouterLink, SceneView, SiteAbout, SiteBlockView, SiteReviews, SiteWorkView, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.quiet]': '!motion.on()' },
  templateUrl: './smile.page.html',
  styleUrls: ['./smile.page.scss', './smile.tech.scss', './smile.small.scss'],
})
export class SmilePage {
  protected readonly store = inject(PortalStore);
  protected readonly auth = inject(PatientAuth);
  protected readonly motion = inject(Motion);
  private readonly injector = inject(Injector);
  private readonly i18n = inject(I18n);
  protected readonly year = new Date().getFullYear();
  protected readonly marks = Array.from({ length: 19 }, (_, i) => 5 + (i + 1) * 14.5);
  protected readonly sparks = [[128, 170, 2], [176, 262, 3], [214, 236, 1.6], [262, 312, 2.4], [330, 322, 1.8], [402, 318, 2.6], [470, 308, 1.6], [540, 300, 2.8], [600, 250, 1.8], [652, 216, 2.6], [700, 140, 2], [744, 40, 2.4], [60, 40, 1.8]];
  protected readonly moments = [{ at: 0.4, label: 'portal.site.momentTooth' }, { at: 2.4, label: 'portal.site.momentScan' }, { at: 5, label: 'portal.site.momentModel' }, { at: 10, label: 'portal.site.momentSmile' }];
  /** What the clinic shows, in its order (docs 5.11). */
  protected readonly parts = computed(() => sitePartsOf(this.store.clinic()));
  protected has = (id: string) => this.parts().some((p) => p.id === id);
  /** The clinic's own pictures by their place. */
  protected readonly own = computed(() => this.store.clinic()?.site.pictures ?? {});
  protected readonly promises = computed(() => {
    const t = this.store.clinic()?.site.texts, own = this.own(), say = (key: string) => this.i18n.t(key);
    return [
      { title: t?.promise1Title || say('portal.site.comfort'), text: t?.promise1Text || say('portal.site.comfortText'), own: own['promise1'], picture: 'smile', wide: true, lens: false },
      { title: t?.promise2Title || say('portal.site.precision'), text: t?.promise2Text || say('portal.site.precisionText'), own: own['promise2'], picture: 'open', wide: false, lens: true },
      { title: t?.promise3Title || say('portal.site.personal'), text: t?.promise3Text || say('portal.site.personalText'), own: own['promise3'], picture: 'tooth', wide: false, lens: false },
    ];
  });
  protected readonly links = computed(() => {
    return [
      { to: 'treatments', label: 'portal.site.navTreatments', show: this.has('treatments') }, { to: 'technology', label: 'portal.site.navTechnology', show: this.has('technology') }, { to: 'work', label: 'portal.site.navWork', show: this.has('work') },
      { to: this.has('about') ? 'about' : 'team', label: 'portal.site.navAbout', show: this.has('about') || this.has('team') }, { to: 'reviews', label: 'portal.site.navReviews', show: this.has('reviews') }, { to: 'contact', label: 'portal.site.navContact', show: this.has('contact') },
    ].filter((l) => l.show);
  });
  /** The dot on the ring around the tooth: the metal of the look. */
  protected readonly accent = computed(() => (this.store.clinic()?.site.look === 'rose' ? '#c08a6a' : '#c29a5f'));
  protected readonly offers = computed(() => new Set(this.store.clinic()?.services.flatMap((s) => s.practitionerIds)));
  protected readonly short = initials;
  protected readonly map = mapLink;
  /** Only if there is one place to go to; several are under "Find us". */
  protected readonly address = computed(() => { const b = this.store.clinic()?.branches ?? []; return b.length === 1 ? b[0].address : null; });
  /** Above the headline: open now (at any place), and what patients say. */
  protected readonly chips = computed(() => {
    const c = this.store.clinic(), states = (c?.branches ?? []).filter((b) => b.hours.length).map((b) => openNow(b)), s = states.find((x) => x.open) ?? states[0];
    if (!c || (!s && !c.reviews.count)) return null;
    return { open: s?.open ?? false, time: s?.time ?? '', day: s?.day ?? null, state: !s ? '' : s.open ? 'portal.site.openUntil' : s.day ? 'portal.site.opensOn' : s.time ? 'portal.site.opensAt' : 'portal.site.closedNow' };
  });
  protected readonly menu = signal(false);
  protected readonly shade = signal(50);

  // ---- Treatments
  protected readonly searching = signal(false);
  protected readonly query = signal('');
  protected readonly found = computed(() => {
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    const fits = this.store.clinic()?.services.filter((s) => words.every((w) => `${s.name} ${s.category}`.toLowerCase().includes(w))) ?? [];
    // Treatments of the teeth come first, and neighbours do not show the same picture when their names leave a choice.
    const shown = fits.map((s) => ({ ...s, own: PICTURES.find(([p]) => p.test(`${s.name} ${s.category}`))?.[1] }));
    return [...shown.filter((s) => s.own), ...shown.filter((s) => !s.own)].map((s, i) => ({ ...s, picture: s.own ?? TURNS[i % TURNS.length] }));
  });
  private readonly shelf = viewChild<ElementRef<HTMLElement>>('shelf');
  private readonly finder = viewChild<ElementRef<HTMLInputElement>>('finder');
  protected slide(way: number): void {
    const list = this.shelf()?.nativeElement;
    if (!list) return;
    // At the end it starts again.
    const last = list.scrollWidth - list.clientWidth, at = list.scrollLeft, to = way > 0 && at >= last - 4 ? 0 : way < 0 && at <= 4 ? last : at + way * list.clientWidth * 0.8;
    list.scrollTo({ left: to, behavior: this.smooth });
  }
  protected find(): void {
    this.searching.set(true);
    this.show('treatments', false);
    afterNextRender(() => this.finder()?.nativeElement.focus({ preventScroll: true }), { injector: this.injector });
  }

  // ---- Moving around
  private readonly smooth: ScrollBehavior = this.motion.calm ? 'auto' : 'smooth';
  protected go(event: Event, to: string): void {
    event.preventDefault();
    this.show(to, true);
  }
  private show(id: string, focus: boolean): void {
    this.menu.set(false);
    const place = document.getElementById(id);
    place?.scrollIntoView({ behavior: this.smooth, block: 'start' });
    if (focus) place?.focus({ preventScroll: true });
  }

  // ---- The golden smile is drawn when it comes into view.
  private readonly closing = viewChild<ElementRef<HTMLElement>>('closing');
  protected readonly drawn = signal(false);
  /** The last part is there, with a button of its own: the bar at the thumb goes. */
  protected readonly ending = signal(false);
  /** The first button to book is above the screen now. */
  protected readonly past = signal(false);
  private readonly act = viewChild<ElementRef<HTMLElement>>('act');
  constructor() {
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      if (location.hash.length > 1) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
      const act = this.act()?.nativeElement;
      if (act && typeof IntersectionObserver !== 'undefined') {
        const gone = new IntersectionObserver(([e]) => this.past.set(!e.isIntersecting && e.boundingClientRect.top < 0));
        gone.observe(act);
        destroyed.onDestroy(() => gone.disconnect());
      }
      const el = this.closing()?.nativeElement;
      if (!el || typeof IntersectionObserver === 'undefined') return this.drawn.set(true);
      const near = new IntersectionObserver(([e]) => this.ending.set(e.isIntersecting || e.boundingClientRect.top < 0), { rootMargin: '0px 0px -40% 0px' });
      near.observe(el);
      destroyed.onDestroy(() => near.disconnect());
      if (this.motion.calm) return this.drawn.set(true);
      const seen = new IntersectionObserver(([e]) => this.drawn.set(e.isIntersecting), { threshold: 0.45 });
      seen.observe(el);
      destroyed.onDestroy(() => seen.disconnect());
    });
  }
}
