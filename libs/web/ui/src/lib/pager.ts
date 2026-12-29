import { afterNextRender, ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, Injector, input } from '@angular/core';
import { I18n, PAGE_SIZE, type PageView, TranslatePipe } from '@rivecore/web-core';
import { Icon } from './icon';

/**
 * Below a list that comes in pages: <rc-pager [of]="pages" />, with `listPages()` or `serverPages()` of web-core.
 * Put it right after the list: a new page is shown from its beginning. A list with one page has no pager.
 */
@Component({
  selector: 'rc-pager',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'group', '[attr.aria-label]': 'title()' },
  template: `
    @let p = of();
    @if (p.index() > 0 || p.more()) {
      <p role="status">{{ (p.total() === null ? 'app.pages.range' : 'app.pages.rangeOf') | t: { from: from(), to: from() + p.rows().length - 1, total: p.total() ?? '' } }}</p>
      <!-- aria-disabled: a button that disappears from under the finger would lose the place on the page. -->
      <button type="button" class="rc-btn back" [attr.aria-disabled]="p.index() === 0 || null" (click)="go(p.index() - 1)"><rc-icon name="chevron" /><span>{{ 'app.pages.previous' | t }}</span></button>
      @for (n of numbers(); track $index) {
        @if (n === null) {<span class="gap" aria-hidden="true">…</span>}
        @else {<button type="button" class="rc-btn n" [attr.aria-current]="n === p.index() ? 'page' : null" [attr.aria-label]="'app.pages.page' | t: { n: n + 1 }" (click)="go(n)">{{ n + 1 }}</button>}
      }
      <button type="button" class="rc-btn next" [attr.aria-disabled]="!p.more() || null" (click)="go(p.index() + 1)"><span>{{ 'app.pages.next' | t }}</span><rc-icon name="chevron" /></button>
    }
  `,
  styles: `
    :host { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--rc-space-2); } :host:not(:has(p)) { display: none; }
    p { flex: 1 1 10rem; margin: 0; color: var(--rc-text-muted); font-variant-numeric: tabular-nums; }
    .n { min-inline-size: var(--rc-target); padding-inline: var(--rc-space-2); font-variant-numeric: tabular-nums; } .n[aria-current] { border-color: var(--rc-brand); background: var(--rc-brand-soft); color: var(--rc-brand-strong); }
    [aria-disabled] { opacity: 0.5; cursor: default; } .back rc-icon { transform: rotate(90deg); } .next rc-icon { transform: rotate(-90deg); }
    @media (max-width: 600px) { p { flex-basis: 100%; text-align: center; } .n, .gap { display: none; } .back, .next { flex: 1; } }
    @media print { :host { display: none; } }
  `,
})
export class Pager {
  readonly of = input.required<PageView>();
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly i18n = inject(I18n);
  protected title = () => this.i18n.t('app.pages.title');
  private asked = false;
  protected readonly from = computed(() => this.of().index() * PAGE_SIZE + 1);
  /** The first, the last, and those around this one; null where some are left out. */
  protected readonly numbers = computed(() => {
    const total = this.of().total(), at = this.of().index();
    if (total === null) return [];
    const last = Math.ceil(total / PAGE_SIZE) - 1, near = Array.from({ length: last + 1 }, (_, i) => i).filter((i) => i === 0 || i === last || Math.abs(i - at) <= 1);
    return near.flatMap((i, k) => (k && i - near[k - 1] > 1 ? [null, i] : [i]));
  });

  constructor() {
    effect(() => {
      this.of().index();
      if (!this.asked) return;
      this.asked = false;
      afterNextRender(() => {
        const list = this.el.previousElementSibling;
        if (!(list instanceof HTMLElement) || list.getBoundingClientRect().top >= 80) return;
        // Not under the header, which stays in sight.
        list.style.scrollMarginBlockStart = 'calc(var(--rc-top, 0px) + var(--rc-space-4))';
        list.scrollIntoView({ block: 'start' });
      }, { injector: this.injector });
    });
  }
  protected go(index: number): void {
    const p = this.of();
    if (index < 0 || index === p.index() || (index > p.index() && !p.more())) return;
    this.asked = true;
    p.go(index);
  }
}
