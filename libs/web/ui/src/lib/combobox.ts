import { ChangeDetectionStrategy, Component, computed, DestroyRef, type ElementRef, inject, input, output, signal, viewChild } from '@angular/core';

export interface ComboOption<T = unknown> {
  label: string;
  detail?: string;
  value: T;
}
let seq = 0;

/**
 * Finds while typing and hands over what was chosen; the field is then empty for the next one.
 * With `typed`, the text itself can be chosen as well. Arrow keys, Enter and Escape work.
 * Enter right after typing searches at once and takes the only thing found: that is what a barcode scanner does.
 *   <rc-combobox label="Medicine" [search]="find" (picked)="add($event)" />
 */
@Component({
  selector: 'rc-combobox',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(focusout)': 'left($event)' },
  template: `
    <label [attr.for]="id">{{ label() }}</label>
    <input #box class="rc-input" [id]="id" role="combobox" autocomplete="off" spellcheck="false" maxlength="100" aria-autocomplete="list" [placeholder]="placeholder()" [value]="text()" [disabled]="disabled()"
      [attr.aria-expanded]="open()" [attr.aria-controls]="open() ? id + '-list' : null" [attr.aria-activedescendant]="open() && active() >= 0 ? id + '-' + active() : null" (input)="type(box.value)" (keydown)="key($event)" />
    @if (open()) {
      <ul role="listbox" [id]="id + '-list'" [attr.aria-label]="label()">
        @for (o of all(); track $index) {
          <!-- The focus stays in the field; aria-activedescendant and its keys reach every option. -->
          <!-- eslint-disable-next-line @angular-eslint/template/click-events-have-key-events, @angular-eslint/template/interactive-supports-focus -->
          <li role="option" [id]="id + '-' + $index" [class.active]="$index === active()" [attr.aria-selected]="$index === active()" (mousedown)="$event.preventDefault()" (click)="choose($index)">{{ o.label }}@if (o.detail) {<span class="rc-muted">{{ o.detail }}</span>}</li>
        }
      </ul>
    }
    @if (problem()) {<p class="error" role="alert">{{ problem() }}</p>}
  `,
  styles: `
    :host { position: relative; display: grid; align-content: start; gap: var(--rc-space-1); }
    label { font-weight: 600; }
    ul { position: absolute; z-index: 10; inset-block-start: 100%; inset-inline: 0; max-block-size: 20rem; margin: var(--rc-space-1) 0 0; padding: 0; overflow-y: auto; border: 1px solid var(--rc-border-strong); border-radius: var(--rc-radius); background: var(--rc-surface-raised); box-shadow: var(--rc-shadow-2); list-style: none; }
    li { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--rc-space-3); min-block-size: var(--rc-target); padding: var(--rc-space-2) var(--rc-space-3); cursor: pointer; }
    li.active, li:hover { background: var(--rc-brand-soft); }
    .error { color: var(--rc-danger); }
  `,
})
export class Combobox<T = unknown> {
  readonly label = input.required<string>();
  readonly placeholder = input('');
  readonly disabled = input(false);
  readonly search = input.required<(text: string) => Promise<readonly ComboOption<T>[]>>();
  /** The words of the entry for the text as it was typed; without it only found entries can be chosen. */
  readonly typed = input<(text: string) => string>();
  readonly picked = output<T>();
  readonly entered = output<string>();
  protected readonly id = `rc-combo-${++seq}`;
  protected readonly text = signal('');
  protected readonly found = signal<readonly ComboOption<T>[]>([]);
  protected readonly active = signal(-1);
  protected readonly shown = signal(false);
  protected readonly problem = signal('');
  protected readonly all = computed((): readonly { label: string; detail?: string }[] => {
    const text = this.text().trim(), typed = this.typed();
    return typed && text ? [...this.found(), { label: typed(text) }] : this.found();
  });
  protected readonly open = computed(() => this.shown() && this.all().length > 0);
  private readonly box = viewChild.required<ElementRef<HTMLInputElement>>('box');
  private timer?: ReturnType<typeof setTimeout>;
  /** The list does not belong to the text yet. */
  private waiting = false;
  private latest = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }
  focus = () => this.box().nativeElement.focus();

  protected type(text: string): void {
    this.text.set(text);
    this.problem.set('');
    clearTimeout(this.timer);
    this.waiting = true;
    this.timer = setTimeout(() => void this.find(), 200);
  }
  private async find(scanned = false): Promise<void> {
    const text = this.text().trim(), mine = ++this.latest;
    clearTimeout(this.timer);
    if (text.length < 2) return void (this.found.set([]), this.shown.set(false));
    try {
      const found = await this.search()(text);
      if (mine !== this.latest) return; // a later search is on its way, or something was chosen
      this.found.set(found);
      this.waiting = false;
      this.active.set(this.all().length ? 0 : -1);
      if (scanned && found.length === 1) return this.choose(0);
    } catch (e) {
      if (mine !== this.latest) return;
      this.found.set([]);
      this.problem.set((e as Error).message);
    }
    this.shown.set(true);
  }
  protected key(e: KeyboardEvent): void {
    const n = this.all().length;
    if (e.key === 'Enter') {
      e.preventDefault(); // never sends the form around it
      if (this.waiting) void this.find(!this.typed());
      else if (this.open() && this.active() >= 0) this.choose(this.active());
    } else if (e.key === 'Escape' && this.open()) {
      e.preventDefault();
      e.stopPropagation(); // closes the list, not the panel or dialog around it
      this.shown.set(false);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n) {
      e.preventDefault();
      this.shown.set(true);
      this.active.update((i) => (i + (e.key === 'ArrowDown' ? 1 : n - 1) + (i < 0 && e.key === 'ArrowUp' ? 1 : 0)) % n);
    }
  }
  protected choose(i: number): void {
    const option = this.found()[i], text = this.text().trim();
    this.latest++;
    this.waiting = false;
    clearTimeout(this.timer);
    this.text.set('');
    this.box().nativeElement.value = '';
    this.found.set([]);
    this.shown.set(false);
    if (option) this.picked.emit(option.value);
    else this.entered.emit(text);
  }
  protected left(e: FocusEvent): void {
    if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) this.shown.set(false);
  }
}
