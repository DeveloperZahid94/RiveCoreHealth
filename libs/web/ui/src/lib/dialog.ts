import { ChangeDetectionStrategy, Component, type ElementRef, input, output, viewChild } from '@angular/core';

/** Native modal dialog: the browser provides focus trap, Escape and focus return. */
@Component({
  selector: 'rc-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog [class.wide]="wide()" [attr.aria-label]="heading()" (close)="closed.emit(dialog.returnValue)">
      <h2>{{ heading() }}</h2>
      <ng-content />
      <footer><ng-content select="[rcDialogActions]" /></footer>
    </dialog>
  `,
  styles: `
    :host { display: contents; } /* closed, it takes no place in a grid */
    dialog { inline-size: min(32rem, calc(100vw - 2 * var(--rc-space-4))); padding: var(--rc-space-6); border: 0; border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); color: var(--rc-text); box-shadow: var(--rc-shadow-3); }
    dialog::backdrop { background: var(--rc-scrim); }
    dialog { transition: opacity var(--rc-duration) var(--rc-ease), translate var(--rc-duration) var(--rc-ease); }
    @starting-style { dialog[open] { opacity: 0; translate: 0 12px; } }
    dialog.wide { inline-size: min(52rem, calc(100vw - 2 * var(--rc-space-4))); }
    h2 { font-size: var(--rc-text-lg); margin-block-end: var(--rc-space-3); }
    footer { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--rc-space-2); margin-block-start: var(--rc-space-6); }
    /* On a phone it comes from below, as wide as the screen, with its buttons under the thumb. */
    @media (max-width: 600px) {
      dialog, dialog.wide { inline-size: 100%; max-inline-size: 100%; max-block-size: 92dvh; margin-block-end: 0; padding: var(--rc-space-4); padding-block-end: max(var(--rc-space-4), env(safe-area-inset-bottom)); border-end-start-radius: 0; border-end-end-radius: 0; }
      footer { margin-block-start: var(--rc-space-4); }
      footer ::ng-deep .rc-btn { flex: 1 1 auto; }
    }
  `,
})
export class Dialog {
  readonly heading = input.required<string>();
  /** For lists and long forms. */
  readonly wide = input(false);
  /** The value passed to close(); empty when dismissed with Escape. */
  readonly closed = output<string>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  open(): void {
    const el = this.dialog().nativeElement;
    el.returnValue = '';
    el.showModal();
  }
  close(result = ''): void {
    this.dialog().nativeElement.close(result);
  }
}
