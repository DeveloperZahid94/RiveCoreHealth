import { inject, Injectable, signal } from '@angular/core';
import { DOCUMENT } from '@angular/common';

/** Whether the pictures of the website move. Anybody can stop them (WCAG 2.2.2); a device that asks for calm starts still. */
@Injectable({ providedIn: 'root' })
export class Motion {
  private readonly window = inject(DOCUMENT).defaultView;
  readonly calm = this.window?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  readonly on = signal(!this.calm);
  toggle = () => this.on.update((v) => !v);
}
