import { ChangeDetectionStrategy, Component, DestroyRef, type ElementRef, inject, input, output, signal, viewChild } from '@angular/core';

/** Widths in rem, narrowest first: with fields in one, two, three and four columns. */
const WIDTHS = [32, 48, 64, 80];

/**
 * Native modal dialog: the browser provides focus trap, Escape and focus return. It takes the
 * narrowest width at which everything is visible without scrolling. Only what does not fit at any
 * width, such as a long list or a phone, scrolls, between the heading and the buttons.
 */
@Component({
  selector: 'rc-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:resize)': 'fit(true)' },
  template: `
    <dialog #dialog [style.--w]="width() + 'rem'" [style.--cols]="width() / 16 - 1" [class.grown]="width() > 32" [attr.aria-label]="heading()" (close)="ended()">
      <h2>{{ heading() }}</h2>
      <div #body class="body"><div #content class="content"><ng-content /></div></div>
      <footer><ng-content select="[rcDialogActions]" /></footer>
    </dialog>
  `,
  styles: `
    :host { display: contents; } /* closed, it takes no place in a grid */
    dialog { flex-direction: column; inline-size: min(var(--w), calc(100vw - 2 * var(--rc-space-4))); max-inline-size: none; max-block-size: calc(100dvh - 2 * var(--rc-space-4)); overflow: hidden; padding: var(--rc-space-6); border: 0; border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); color: var(--rc-text); box-shadow: var(--rc-shadow-3); }
    dialog[open] { display: flex; }
    dialog::backdrop { background: var(--rc-scrim); }
    dialog { transition: opacity var(--rc-duration) var(--rc-ease), translate var(--rc-duration) var(--rc-ease); }
    @starting-style { dialog[open] { opacity: 0; translate: 0 12px; } }
    h2 { flex: none; font-size: var(--rc-text-lg); margin-block-end: var(--rc-space-3); }
    .body { flex: 0 1 auto; min-block-size: 0; overflow: auto; margin: calc(-1 * var(--rc-space-1)); padding: var(--rc-space-1); } /* room for the focus ring */
    footer { flex: none; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--rc-space-2); margin-block-start: var(--rc-space-6); }
    footer:empty { display: none; }
    @media (max-width: 600px) {
      /* On a phone it comes from below, as wide as the screen, with its buttons under the thumb. */
      dialog { inline-size: 100%; max-inline-size: 100%; max-block-size: 92dvh; margin-block-end: 0; padding: var(--rc-space-4); padding-block-end: max(var(--rc-space-4), env(safe-area-inset-bottom)); border-end-start-radius: 0; border-end-end-radius: 0; }
      footer { margin-block-start: var(--rc-space-4); }
      footer ::ng-deep .rc-btn { flex: 1 1 auto; }
    }
    @media (min-width: 601px) {
      /* Fields side by side, as many as --cols; what is not a field takes a whole row. */
      .grown .content ::ng-deep {
        > .rc-stack, > form > .rc-stack, > .rc-stack > form.rc-stack {
          grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); align-items: start;
          > * { grid-column: 1 / -1; }
          > fieldset { align-self: stretch; } /* Safari forgets the height of its legend otherwise */
          > .rc-fields { display: contents; }
          > rc-field, > rc-combobox, > .rc-check, > .rc-cell, > .rc-fields > * { grid-column: auto; }
          > .rc-check { align-self: end; }
          > rc-field:has(textarea) { grid-column: span 2; }
        }
        .rc-group .rc-fields { grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); }
      }
    }
    @media (min-width: 601px) and (max-height: 800px) {
      dialog { padding: var(--rc-space-4) var(--rc-space-6); }
      footer { margin-block-start: var(--rc-space-4); }
      .grown .content ::ng-deep .rc-stack { row-gap: var(--rc-space-3); }
    }
  `,
})
export class Dialog {
  readonly heading = input.required<string>();
  /** Starts wider, for lists and pictures. */
  readonly wide = input(false);
  /** The value passed to close(); empty when dismissed with Escape. */
  readonly closed = output<string>();
  protected readonly width = signal(WIDTHS[0]);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly body = viewChild.required<ElementRef<HTMLElement>>('body');
  private readonly content = viewChild.required<ElementRef<HTMLElement>>('content');
  private watch?: ResizeObserver;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.watch?.disconnect());
  }

  open(): void {
    const el = this.dialog().nativeElement;
    el.returnValue = '';
    el.showModal();
    this.fit(true);
    // More fields or an answer from the server may arrive later.
    this.watch ??= new ResizeObserver(() => this.fit(false));
    this.watch.observe(this.content().nativeElement);
  }
  close(result = ''): void {
    this.dialog().nativeElement.close(result);
  }
  protected ended(): void {
    this.watch?.disconnect();
    this.closed.emit(this.dialog().nativeElement.returnValue);
  }

  /** While open it only grows, so it does not jump about. */
  protected fit(anew: boolean): void {
    const el = this.dialog().nativeElement, body = this.body().nativeElement;
    if (!el.open) return;
    const from = anew ? WIDTHS[this.wide() ? 1 : 0] : this.width();
    let best = from, least = Infinity;
    for (const w of WIDTHS.filter((x) => x >= from)) {
      this.show(el, w);
      const hidden = body.scrollHeight - body.clientHeight;
      if (hidden < least - 1) [best, least] = [w, hidden];
      if (hidden <= 1) break;
    }
    this.show(el, best);
    this.width.set(best);
  }
  /** At once, to measure it; the template says the same afterwards. */
  private show(el: HTMLElement, w: number): void {
    el.style.setProperty('--w', `${w}rem`);
    el.style.setProperty('--cols', `${w / 16 - 1}`);
    el.classList.toggle('grown', w > 32);
  }
}
