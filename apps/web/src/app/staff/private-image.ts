import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { Icon, type IconName } from '@rivecore/ui';
import { PatientApi } from './patient-api';

/** A picture only signed-in people may see: loaded with their token, kept in memory only (P-10). */
@Component({
  selector: 'rc-private-image',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (src(); as s) {<img [src]="s" [alt]="alt()" />} @else {<rc-icon [name]="empty()" />}`,
  styles: `
    :host { display: grid; flex: none; place-items: center; overflow: hidden; inline-size: 4rem; block-size: 4rem; border-radius: var(--rc-radius-card); background: var(--rc-surface-sunken); color: var(--rc-text-muted); font-size: var(--rc-text-lg); }
    img { inline-size: 100%; block-size: 100%; object-fit: cover; }
  `,
})
export class PrivateImage {
  /** Address below /staff; null when there is no picture. */
  readonly path = input.required<string | null>();
  /** Change it to load again. */
  readonly version = input<unknown>();
  readonly alt = input('');
  readonly empty = input<IconName>('user');
  protected readonly src = signal('');

  constructor() {
    const api = inject(PatientApi);
    effect((onCleanup) => {
      const path = this.path();
      this.version();
      let url = '', gone = false;
      onCleanup(() => {
        gone = true;
        this.src.set('');
        if (url) URL.revokeObjectURL(url);
      });
      if (!path) return;
      api.file(path).then((blob) => {
        if (gone || !blob) return;
        this.src.set((url = URL.createObjectURL(blob)));
      }, () => undefined); // the picture is a help, not the record: without it the icon stays
    });
  }
}
