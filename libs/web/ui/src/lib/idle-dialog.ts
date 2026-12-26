import { ChangeDetectionStrategy, Component, effect, inject, viewChild } from '@angular/core';
import { IdleService, TranslatePipe } from '@rivecore/web-core';
import { Dialog } from './dialog';

/** "Are you still there?" in the last minute of the idle limit. */
@Component({
  selector: 'rc-idle-dialog',
  imports: [Dialog, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="'app.idle.title' | t" (closed)="closed()">
      <p>{{ 'app.idle.text' | t }}</p>
      <p class="left" aria-hidden="true">{{ 'app.idle.left' | t: { n: idle.secondsLeft() ?? 0 } }}</p>
      <button rcDialogActions type="button" class="rc-btn rc-btn-primary" (click)="idle.active()">{{ 'app.idle.stay' | t }}</button>
    </rc-dialog>
  `,
  styles: `.left { margin-block-start: var(--rc-space-3); font-size: var(--rc-text-lg); font-weight: 600; }`,
})
export class IdleDialog {
  protected readonly idle = inject(IdleService);
  protected readonly dialog = viewChild.required(Dialog);
  private shown = false;

  /** Dismissed without a key or a click that counts, such as the back gesture on a phone. */
  protected closed(): void {
    if (this.idle.secondsLeft() !== null) this.idle.active();
  }
  constructor() {
    effect(() => {
      const warn = this.idle.secondsLeft() !== null;
      if (warn === this.shown) return;
      this.shown = warn;
      if (warn) this.dialog().open();
      else this.dialog().close();
    });
  }
}
