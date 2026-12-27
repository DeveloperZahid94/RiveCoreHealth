import { ChangeDetectionStrategy, Component, type ElementRef, input, output, viewChild } from '@angular/core';

/** Native modal dialog: the browser provides focus trap, Escape and focus return. */
@Component({
  selector: 'rc-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog [attr.aria-label]="heading()" (close)="closed.emit(dialog.returnValue)">
      <h2>{{ heading() }}</h2>
      <ng-content />
      <footer><ng-content select="[rcDialogActions]" /></footer>
    </dialog>
  `,
  styles: `
    :host { display: contents; } /* closed, it takes no place in a grid */
    dialog { inline-size: min(32rem, calc(100vw - 2 * var(--rc-space-4))); padding: var(--rc-space-6); border: 0; border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); color: var(--rc-text); box-shadow: var(--rc-shadow-3); }
    dialog::backdrop { background: var(--rc-scrim); }
    h2 { font-size: var(--rc-text-lg); margin-block-end: var(--rc-space-3); }
    footer { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--rc-space-2); margin-block-start: var(--rc-space-6); }
  `,
})
export class Dialog {
  readonly heading = input.required<string>();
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
