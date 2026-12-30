import { HttpClient } from '@angular/common/http';
import { computed, DOCUMENT, inject, Injectable, isDevMode, signal } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { API_BASE, type BookingWord, type PublicClinic, SIMPLE_SECTIONS, SITE_SECTIONS, siteSections } from '@rivecore/contracts';
import { ApiError, I18n, PatientAuth } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';

/** The clinic whose pages are open: what its public page says, and its colours. */
@Injectable({ providedIn: 'root' })
export class PortalStore {
  readonly clinic = signal<PublicClinic | null>(null);
  readonly base = computed(() => `/c/${this.clinic()?.slug ?? ''}`);
  private readonly http = inject(HttpClient);
  private readonly i18n = inject(I18n);
  private readonly document = inject(DOCUMENT);

  /** A text of the booking: the clinic's own, or that of the software (docs 5.3). */
  word = (word: BookingWord, key: string) => this.clinic()?.questions.words[word] ?? this.i18n.t(key);
  /** Address of something public of this clinic. */
  url = (path = '', slug = this.clinic()?.slug) => `${API_BASE}/public/clinics/${slug}${path}`;
  /** A picture that the clinic put on its website. */
  picture = (id: string) => this.url(`/pictures/${id}`);
  photo = (practitionerId: string) => this.url(`/practitioners/${practitionerId}/photo`);

  async open(slug: string): Promise<boolean> {
    if (this.clinic()?.slug === slug) return true;
    try {
      await this.load(slug);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return false;
      throw e;
    }
    this.document.documentElement.dataset['theme'] = this.clinic()?.theme;
    this.installable(slug);
    return true;
  }
  /** Again, when the clinic changed something meanwhile. */
  async load(slug = this.clinic()?.slug): Promise<void> {
    this.clinic.set(await firstValueFrom(this.http.get<PublicClinic>(this.url('', slug))));
  }
  /** Each clinic's pages can be put on the home screen as an app of their own. */
  private installable(slug: string): void {
    const link = this.document.querySelector<HTMLLinkElement>('link[rel=manifest]') ?? this.document.head.appendChild(this.document.createElement('link'));
    link.rel = 'manifest';
    link.href = this.url('/manifest.webmanifest', slug);
    if (!isDevMode()) void navigator.serviceWorker?.register('/c/sw.js').catch(() => undefined); // an extra, not a need
  }
}

/** The parts of the website that have something to show, in the clinic's order. Every second picture stands on the other side. */
export function sitePartsOf(c: PublicClinic | null) {
  if (!c) return [];
  const { site } = c, known = site.design === 'simple' ? SIMPLE_SECTIONS : SITE_SECTIONS, order = siteSections(site.sections, site.blocks).filter((s) => (known as readonly string[]).includes(s.id) || site.blocks.some((b) => b.id === s.id));
  // The simple design has nothing of its own to say about a clinic.
  const about = site.design !== 'simple' || !!site.texts.aboutText || !!site.pictures['about'];
  let stories = 0;
  return order.filter((s) => s.on && (s.id !== 'treatments' || c.services.length) && (s.id !== 'team' || (site.team && c.practitioners.length)) && (s.id !== 'work' || site.work.length) && (s.id !== 'about' || about) && (s.id !== 'reviews' || c.reviews.items.length)).flatMap(({ id }) => {
    const block = site.blocks.find((b) => b.id === id);
    if (block && !block.title && !block.text && !block.pictures.length && !block.items.length) return []; // not written yet
    return [{ id, block, turned: block?.kind === 'story' && stories++ % 2 === 1 }];
  });
}

/** Unknown clinics and closed portals lead to one page that says what to do. */
export const clinicOpen: CanActivateFn = async (route) => {
  const slug = String(route.paramMap.get('slug'));
  const store = inject(PortalStore), auth = inject(PatientAuth), router = inject(Router);
  auth.useClinic(slug);
  return (await store.open(slug)) || router.createUrlTree(['/c', slug, 'closed']);
};
