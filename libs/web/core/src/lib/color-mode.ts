import { computed, DOCUMENT, effect, inject, Injectable, signal } from '@angular/core';

const KEY = 'rc-mode';

/** Light or dark (docs 7.6). What a person chose stays on this device; before that, a page starts as it was designed: light, or dark for a dark website. */
@Injectable({ providedIn: 'root' })
export class ColorMode {
  /** The design of the page that is open is dark. The website sets it, and takes it back. */
  readonly designed = signal(false);
  private readonly chosen = signal<string | null>(localStorage.getItem(KEY));
  readonly dark = computed(() => (this.chosen() ? this.chosen() === 'dark' : this.designed()));

  constructor() {
    const root = inject(DOCUMENT).documentElement;
    effect(() => { if (this.dark()) root.dataset['mode'] = 'dark'; else delete root.dataset['mode']; });
    // Changed in another window of this browser.
    globalThis.addEventListener?.('storage', (e) => { if (e.key === KEY) this.chosen.set(e.newValue); });
  }
  toggle(): void {
    const to = this.dark() ? 'light' : 'dark';
    this.chosen.set(to);
    localStorage.setItem(KEY, to);
  }
}
