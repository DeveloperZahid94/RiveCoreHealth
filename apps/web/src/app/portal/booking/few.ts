import { afterRenderEffect, ChangeDetectionStrategy, Component, computed, DestroyRef, type ElementRef, inject, input, linkedSignal, type Signal, signal } from '@angular/core';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';

/** The arrows below the choices, and the room under them. */
const ARROWS = 60, UNDER = 44, DOCK = 56;

export interface Few<T> { readonly rows: Signal<T[]>; readonly index: Signal<number>; readonly count: Signal<number>; go(index: number): void }

/**
 * As many choices as this window shows without scrolling; the others are one tap away.
 * `box` is the grid they are in, `row` the height of one line of it with its gap.
 */
export function fewAtOnce<T>(o: { all: () => readonly T[]; box: () => ElementRef<HTMLElement> | undefined; row: number; least: number; reset?: () => unknown }): Few<T> {
  const height = signal(innerHeight), width = signal(innerWidth), size = signal(o.least * 2);
  const resized = () => { height.set(innerHeight); width.set(innerWidth); };
  addEventListener('resize', resized);
  inject(DestroyRef).onDestroy(() => removeEventListener('resize', resized));
  afterRenderEffect({
    read: () => {
      const box = o.box()?.nativeElement, count = o.all().length;
      if (!box) return;
      const top = box.getBoundingClientRect().top + scrollY, columns = getComputedStyle(box).gridTemplateColumns.split(' ').length;
      const room = height() - top - UNDER - (width() <= 600 && document.querySelector('.rc-dock') ? DOCK : 0);
      const fits = (space: number) => Math.max(o.least, Math.floor(space / o.row)) * columns;
      size.set(count <= fits(room) ? fits(room) : fits(room - ARROWS));
    },
  });
  const wanted = linkedSignal({ source: () => o.reset?.(), computation: () => 0 });
  const count = computed(() => Math.max(1, Math.ceil(o.all().length / size()))), index = computed(() => Math.min(wanted(), count() - 1));
  return { index, count, rows: computed(() => o.all().slice(index() * size(), (index() + 1) * size())), go: (i) => wanted.set(Math.max(0, Math.min(i, count() - 1))) };
}

/** Back and forth between the choices. */
@Component({
  selector: 'rc-few-arrows',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let f = of();
    @if (f.count() > 1) {
      <div role="group" [attr.aria-label]="'app.pages.title' | t">
        <button type="button" class="rc-btn rc-btn-icon" [attr.aria-label]="'app.pages.previous' | t" [attr.aria-disabled]="!f.index() || null" (click)="f.go(f.index() - 1)"><rc-icon name="back" /></button>
        <span role="status">{{ 'portal.few' | t: { n: f.index() + 1, of: f.count() } }}</span>
        <button type="button" class="rc-btn rc-btn-icon" [attr.aria-label]="'app.pages.next' | t" [attr.aria-disabled]="f.index() === f.count() - 1 || null" (click)="f.go(f.index() + 1)"><rc-icon class="flip" name="back" /></button>
      </div>
    }
  `,
  styles: `:host { display: contents; } div { display: flex; align-items: center; justify-content: center; gap: var(--rc-space-4); } span { color: var(--rc-text-muted); font-size: var(--rc-text-sm); font-variant-numeric: tabular-nums; } .flip { rotate: 180deg; } [aria-disabled] { opacity: 0.45; cursor: default; }`,
})
export class FewArrows {
  readonly of = input.required<Few<unknown>>();
}
