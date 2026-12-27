import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, signal } from '@angular/core';
import type { Vitals } from '@rivecore/contracts';
import { bmi } from '@rivecore/domain';
import { TranslatePipe } from '@rivecore/web-core';
import { dayText } from '../appointment-text';
import { MEASURES } from './clinical-text';

const W = 640, H = 220, LEFT = 44, RIGHT = 84, TOP = 16, BOTTOM = 28;
type Read = (v: Vitals) => number | null;
interface Choice { key: string; label: string; unit: string; lines: { label: string; read: Read }[] }
const CHOICES: Choice[] = [
  { key: 'pressure', label: 'staff.vitals.pressure', unit: 'mmHg', lines: [{ label: 'staff.vitals.upper', read: (v) => v.systolic }, { label: 'staff.vitals.lower', read: (v) => v.diastolic }] },
  ...MEASURES.slice(2).map((m) => ({ key: m.key, label: m.label, unit: m.unit, lines: [{ label: '', read: (v: Vitals) => v[m.key] }] })),
  { key: 'bmi', label: 'staff.vitals.bmi', unit: '', lines: [{ label: '', read: (v) => bmi(v.weightKg, v.heightCm) }] },
];

/** One measurement over time. The table beside it holds the same numbers for screen readers (U-5). */
@Component({
  selector: 'rc-vitals-trend',
  imports: [DatePipe, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (offered().length) {
      <label>{{ 'staff.vitals.trendOf' | t }} <select class="rc-input" (change)="key.set($any($event.target).value)">@for (c of offered(); track c.key) {<option [value]="c.key" [selected]="c.key === key()">{{ c.label | t }}</option>}</select></label>
      @if (plot(); as p) {
        <div class="chart">
          <svg [attr.viewBox]="'0 0 ' + width + ' ' + height" aria-hidden="true" (pointermove)="point($event)" (pointerleave)="at.set(null)">
            @for (t of p.ticks; track t.value) {<line class="grid" [attr.x1]="left" [attr.x2]="width - right" [attr.y1]="t.y" [attr.y2]="t.y" /><text [attr.x]="left - 8" [attr.y]="t.y + 4" text-anchor="end">{{ t.value }}</text>}
            <text [attr.x]="left" [attr.y]="height - 6">{{ p.points[0].at | date: 'd MMM y' }}</text>
            <text [attr.x]="width - right" [attr.y]="height - 6" text-anchor="end">{{ p.points[p.points.length - 1].at | date: 'd MMM y' }}</text>
            @if (shown(); as s) {<line class="cross" [attr.x1]="s.x" [attr.x2]="s.x" [attr.y1]="top" [attr.y2]="height - bottom" />}
            @for (l of p.lines; track l.label) {
              <path [attr.d]="l.path" />
              @for (d of l.dots; track d.x) {<circle [attr.cx]="d.x" [attr.cy]="d.y" r="4" />}
              @if (l.dots[l.dots.length - 1]; as end) {<text class="end" [attr.x]="end.x + 10" [attr.y]="end.y + 4">{{ end.value }}@if (l.label) { {{ l.label | t }}}</text>}
            }
          </svg>
          @if (shown(); as s) {<p class="tip" [style.inset-inline-start.%]="(s.x / width) * 100" [class.flip]="s.x > width / 2"><strong>{{ s.text }} {{ p.unit }}</strong><br />{{ s.when }}</p>}
        </div>
      }
    }
  `,
  styles: `
    label { display: flex; align-items: center; gap: var(--rc-space-2); font-weight: 600; } select { inline-size: auto; }
    .chart { position: relative; } svg { display: block; inline-size: 100%; block-size: auto; }
    path { fill: none; stroke: var(--rc-brand); stroke-width: 2; stroke-linejoin: round; } circle { fill: var(--rc-brand); stroke: var(--rc-surface-raised); stroke-width: 2; }
    text { fill: var(--rc-text-muted); font-size: 12px; } .end { fill: var(--rc-text); font-weight: 600; }
    .grid { stroke: var(--rc-border); } .cross { stroke: var(--rc-border-strong); }
    .tip { position: absolute; inset-block-start: 0; margin-inline-start: var(--rc-space-2); padding: var(--rc-space-2); border: 1px solid var(--rc-border); border-radius: var(--rc-radius); background: var(--rc-surface-raised); box-shadow: var(--rc-shadow-2); font-size: var(--rc-text-xs); pointer-events: none; white-space: nowrap; }
    .flip { translate: calc(-100% - 2 * var(--rc-space-2)); }
  `,
})
export class VitalsTrend {
  readonly vitals = input.required<readonly Vitals[]>();
  protected readonly width = W; protected readonly height = H; protected readonly left = LEFT; protected readonly right = RIGHT; protected readonly top = TOP; protected readonly bottom = BOTTOM;
  /** A line needs two values. */
  protected readonly offered = computed(() => CHOICES.filter((c) => this.vitals().filter((v) => c.lines[0].read(v) !== null).length > 1));
  protected readonly key = linkedSignal<Choice[], string>({ source: this.offered, computation: (all, before) => (all.some((c) => c.key === before?.value) ? before?.value : all[0]?.key) ?? '' });
  protected readonly at = signal<number | null>(null);
  protected readonly plot = computed(() => {
    const c = this.offered().find((x) => x.key === this.key());
    if (!c) return null;
    const points = this.vitals().filter((v) => c.lines[0].read(v) !== null).map((v) => ({ when: `${dayText(v.measured.day)}, ${v.measured.time}`, at: v.measured.day, time: Date.parse(v.measuredAt), values: c.lines.map((l) => l.read(v) as number) })).sort((a, b) => a.time - b.time);
    const all = points.flatMap((p) => p.values), low = Math.min(...all), high = Math.max(...all), step = nice((high - low || Math.max(1, high * 0.1)) / 3);
    const from = Math.floor(low / step) * step, to = Math.max(Math.ceil(high / step) * step, from + step), start = points[0].time, span = points[points.length - 1].time - start || 1;
    const x = (t: number) => LEFT + ((t - start) / span) * (W - LEFT - RIGHT), y = (v: number) => H - BOTTOM - ((v - from) / (to - from)) * (H - TOP - BOTTOM);
    return {
      unit: c.unit, points: points.map((p) => ({ x: x(p.time), at: p.at, text: p.values.join('/'), when: p.when })),
      ticks: Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => ({ value: Number((from + i * step).toFixed(2)), y: y(from + i * step) })),
      lines: c.lines.map((l, i) => {
        const dots = points.map((p) => ({ x: x(p.time), y: y(p.values[i]), value: p.values[i] }));
        return { label: l.label, dots, path: dots.map((d, n) => `${n ? 'L' : 'M'}${d.x} ${d.y}`).join('') };
      }),
    };
  });
  protected readonly shown = computed(() => {
    const x = this.at(), p = this.plot()?.points;
    return x === null || !p ? null : p.reduce((best, d) => (Math.abs(d.x - x) < Math.abs(best.x - x) ? d : best));
  });
  protected point(e: PointerEvent): void {
    const box = (e.currentTarget as SVGElement).getBoundingClientRect();
    this.at.set(((e.clientX - box.left) / box.width) * W);
  }
}
/** 1, 2 or 5 times a power of ten. */
function nice(n: number): number {
  const power = 10 ** Math.floor(Math.log10(n)), f = n / power;
  return (f > 5 ? 10 : f > 2 ? 5 : f > 1 ? 2 : 1) * power;
}
