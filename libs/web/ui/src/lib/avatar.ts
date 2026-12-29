import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** The first letters of a name in a circle, beside the written name: it only helps the eye along a list. */
@Component({
  selector: 'rc-avatar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[attr.data-letters]': 'letters()' },
  template: '',
  styles: `
    :host { display: inline-grid; flex: none; place-items: center; inline-size: 2.25rem; block-size: 2.25rem; border-radius: 50%; background: var(--rc-brand-soft); color: var(--rc-brand-strong); font-size: var(--rc-text-xs); font-weight: 700; }
    :host::before { content: attr(data-letters); }
  `,
})
export class Avatar {
  readonly name = input.required<string>();
  protected readonly letters = computed(() => {
    const words = this.name().replace(/^(dr|mr|mrs|ms|prof)\.?\s+/i, '').split(/\s+/).filter(Boolean);
    return [words[0], words.length > 1 ? words[words.length - 1] : ''].map((x) => Array.from(x ?? '')[0] ?? '').join('').toLocaleUpperCase();
  });
}
