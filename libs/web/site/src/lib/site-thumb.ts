import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal } from '@angular/core';

/** A picture of the collection. It is read through the API with the person's own sign-in. */
@Component({
  selector: 'rc-site-thumb',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (url(); as u) {<img [src]="u" [alt]="alt()" />} @else {<span class="rc-skeleton"></span>}`,
  styles: `:host { display: block; overflow: hidden; aspect-ratio: 4 / 3; border-radius: var(--rc-radius); background: var(--rc-surface-sunken); } img, span { display: block; inline-size: 100%; block-size: 100%; object-fit: cover; }`,
})
export class SiteThumb {
  readonly id = input.required<string>();
  readonly read = input.required<(id: string) => Promise<Blob>>();
  readonly alt = input('');
  protected readonly url = signal('');
  constructor() {
    let gone = false;
    const clear = () => { URL.revokeObjectURL(this.url()); };
    effect(() => {
      const id = this.id();
      void this.read()(id).then((b) => {
        if (gone || id !== this.id()) return;
        clear();
        this.url.set(URL.createObjectURL(b));
      }, () => undefined); // the empty frame stays
    });
    inject(DestroyRef).onDestroy(() => { gone = true; clear(); });
  }
}
