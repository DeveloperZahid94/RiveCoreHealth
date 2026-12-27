import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export interface Column {
  label: string;
  value: number;
  /** The value as people read it. */
  text: string;
  /** Which column this is, in full. */
  title: string;
}
const SHORT = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

/** One measure in columns, one colour. The table beside it holds the same numbers for screen readers (U-5). */
@Component({
  selector: 'rc-column-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: `
    <div class="plot">
      @for (t of ticks(); track t.at) {<span class="line" [class.zero]="!t.value" [style.inset-block-end.%]="t.at"><small>{{ t.text }}</small></span>}
      <ol>
        @for (c of bars(); track $index) {
          <li><span class="bar" [class.below]="c.value < 0" [style.inset-block-end.%]="c.from" [style.block-size.%]="c.size"></span>
            <span class="tip" [class.flip]="$index >= bars().length / 2" [style.inset-block-end.%]="c.tip"><strong>{{ c.text }}</strong><br />{{ c.title }}</span></li>
        }
      </ol>
    </div>
    <ol class="labels">@for (c of bars(); track $index) {<li>{{ $index % every() ? '' : c.label }}</li>}</ol>
  `,
  styles: `
    :host { --axis: 3rem; display: block; }
    ol { display: flex; gap: 2px; margin: 0; padding: 0; list-style: none; }
    li { position: relative; flex: 1 1 0; min-inline-size: 0; }
    .plot { position: relative; block-size: 12rem; margin-block-start: var(--rc-space-2); }
    .plot ol { position: absolute; inset: 0; inset-inline-start: var(--axis); }
    .line { position: absolute; inset-inline: var(--axis) 0; border-block-end: 1px solid var(--rc-border); }
    .line.zero { border-color: var(--rc-border-strong); }
    .line small { position: absolute; inset-inline-end: 100%; inset-block-end: -0.75em; padding-inline-end: var(--rc-space-2); }
    small, .labels { color: var(--rc-text-muted); font-size: var(--rc-text-xs); }
    .bar { position: absolute; inset-inline: 0; max-inline-size: 24px; margin-inline: auto; border-radius: 4px 4px 0 0; background: var(--rc-brand); }
    .bar.below { border-radius: 0 0 4px 4px; }
    li:hover .bar { background: var(--rc-brand-strong); }
    .tip { position: absolute; z-index: 1; inset-inline-start: 50%; visibility: hidden; margin-block-end: var(--rc-space-1); padding: var(--rc-space-1) var(--rc-space-2); border: 1px solid var(--rc-border); border-radius: var(--rc-radius); background: var(--rc-surface-raised); box-shadow: var(--rc-shadow-2); font-size: var(--rc-text-xs); pointer-events: none; white-space: nowrap; }
    .tip.flip { inset-inline: auto 50%; }
    li:hover .tip { visibility: visible; }
    .labels { margin-block-start: var(--rc-space-1); padding-inline-start: var(--axis); text-align: center; }
    .labels li { white-space: nowrap; }
    @media print { .bar { print-color-adjust: exact; } }
    @media (forced-colors: active) { .bar { background: CanvasText; } }
  `,
})
export class ColumnChart {
  readonly columns = input.required<readonly Column[]>();
  private readonly scale = computed(() => {
    const all = this.columns().map((c) => c.value), high = Math.max(0, ...all), low = Math.min(0, ...all);
    const step = nice((high - low || 1) / 4, all.every(Number.isInteger)), to = Math.max(Math.ceil(high / step) * step, step), from = Math.floor(low / step) * step;
    return { from, to, step, at: (v: number) => ((v - from) / (to - from)) * 100 };
  });
  protected readonly ticks = computed(() => {
    const { from, to, step, at } = this.scale();
    return Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step).map((value) => ({ value, at: at(value), text: SHORT.format(value) }));
  });
  protected readonly bars = computed(() => {
    const { at } = this.scale(), zero = at(0);
    return this.columns().map((c) => ({ ...c, from: Math.min(zero, at(c.value)), size: Math.abs(at(c.value) - zero), tip: Math.max(zero, at(c.value)) }));
  });
  /** About twelve labels fit on a phone. */
  protected readonly every = computed(() => Math.ceil(this.columns().length / 12));
}
/** 1, 2 or 5 times a power of ten; never half a patient. */
function nice(n: number, whole: boolean): number {
  const power = 10 ** Math.floor(Math.log10(n)), f = n / power, step = (f > 5 ? 10 : f > 2 ? 5 : f > 1 ? 2 : 1) * power;
  return whole ? Math.max(1, step) : step;
}
