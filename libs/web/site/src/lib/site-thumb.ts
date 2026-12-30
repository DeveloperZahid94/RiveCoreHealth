import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal } from '@angular/core';
import { Icon } from '@rivecore/ui';

/** A picture of the collection, or the still picture of a video (null when it has none). It is read through the API with the person's own sign-in. */
@Component({
  selector: 'rc-site-thumb',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `@if (url(); as u) {<img [src]="u" [alt]="alt()" />} @else {<span [class.rc-skeleton]="id()"></span>}@if (video()) {<rc-icon name="play" />}`,
  styles: `:host { position: relative; display: block; overflow: hidden; aspect-ratio: 4 / 3; border-radius: var(--rc-radius); background: var(--rc-surface-sunken); } img, span { display: block; inline-size: 100%; block-size: 100%; object-fit: cover; } rc-icon { position: absolute; inset: 0; margin: auto; padding: 6px; border-radius: 50%; background: rgb(0 0 0 / 0.6); color: #fff; font-size: 1.6rem; }`,
})
export class SiteThumb {
  readonly id = input.required<string | null>();
  readonly video = input(false);
  readonly read = input.required<(id: string) => Promise<Blob>>();
  readonly alt = input('');
  protected readonly url = signal('');
  constructor() {
    let gone = false;
    const clear = () => { URL.revokeObjectURL(this.url()); };
    effect(() => {
      const id = this.id();
      if (!id) return this.url.set('');
      void this.read()(id).then((b) => {
        if (gone || id !== this.id()) return;
        clear();
        this.url.set(URL.createObjectURL(b));
      }, () => undefined); // the empty frame stays
    });
    inject(DestroyRef).onDestroy(() => { gone = true; clear(); });
  }
}
