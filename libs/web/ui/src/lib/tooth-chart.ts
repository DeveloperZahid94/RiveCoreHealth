import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, output, signal } from '@angular/core';
import { ARCHES, type Dentition, isLeft, isPrimary, isUpper, type Numbering, place, type Surface, toothLabel } from '@rivecore/domain';

export interface ToothMark {
  slot: string;
  symbol: string;
  surfaces: readonly Surface[];
  /** Found or made earlier, planned, or done in the visit that is open. */
  layer: 'there' | 'planned' | 'today';
  /** Something wrong, not something made. */
  finding: boolean;
  /** For people who do not see the drawing: "Filling MO, planned". */
  label: string;
}
interface Shape { d: string; look: string }

// One tooth on 40 x 76: the root above, the crown below, as in the upper jaw. The lower jaw is its mirror
// image, so cheek (B) is always outside and tongue (L) inside.
const ZONE = { B: 'M2 36H38L28 46H12Z', L: 'M2 72H38L28 62H12Z', left: 'M2 36L12 46V62L2 72Z', right: 'M38 36L28 46V62L38 72Z', O: 'M12 46H28V62H12Z' };
const CENTRE = { B: [20, 41], L: [20, 67], left: [7, 54], right: [33, 54], O: [20, 54] } as const;
const ROOTS = { one: 'M10 36L17 8Q20 2 23 8L30 36', two: 'M5 36L9 8Q11 3 13 8L18 30H22L27 8Q29 3 31 8L35 36' };
const WHOLE: Record<string, string> = {
  ring: 'M5 39H35V69H5Z', cross: 'M4 8L36 72M36 8L4 72', screw: 'M20 4V34M12 9H28M13 17H27M14 25H26', bridge: 'M0 54H40', up: 'M20 40V66M12 58L20 66L28 58', lock: 'M20 40V60M12 52L20 60L28 52M9 68H31',
  bolt: 'M25 34L15 52H25L15 74', wave: 'M4 33Q10 27 16 33T28 33T38 32', check: 'M12 54L18 60L29 47', other: 'M13 54H27M20 47V61',
};
const zoneOf = (tooth: number, s: Surface): keyof typeof ZONE => (s === 'M' ? (isLeft(tooth) ? 'left' : 'right') : s === 'D' ? (isLeft(tooth) ? 'right' : 'left') : s);
const twoRoots = (tooth: number) => place(tooth) >= (isPrimary(tooth) ? 4 : 6);

function shapes(tooth: number, m: ToothMark): Shape[] {
  const look = `${m.layer}${m.finding ? ' finding' : ''}`;
  if (m.slot === 'surface') return m.surfaces.flatMap((s) => {
    const zone = zoneOf(tooth, s), [x, y] = CENTRE[zone];
    if (m.symbol === 'line') return [{ d: `M${x - 5} ${y}l3-3 4 6 3-3`, look: `stroke ${look}` }];
    return [{ d: ZONE[zone], look: `${m.symbol === 'dots' ? 'tint' : 'area'} ${look}` }, ...(m.symbol === 'dots' ? [{ d: `M${x - 2} ${y}a2 2 0 1 0 4 0a2 2 0 1 0-4 0`, look: `area ${look}` }] : [])];
  });
  const two = twoRoots(tooth);
  if (m.symbol === 'line') return [{ d: m.slot === 'root' ? (two ? 'M11 34V9M29 34V9' : 'M20 34V8') : 'M5 40H35', look: `thick ${look}` }];
  if (m.symbol === 'circle') return (two ? [11, 29] : [20]).map((x) => ({ d: `M${x - 4} 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0`, look: `stroke ${look}` }));
  if (m.symbol === 'check' && !isUpper(tooth)) return [{ d: 'M12 54L18 48L29 61', look: `stroke ${look}` }]; // the lower jaw is drawn upside down
  return [{ d: WHOLE[m.symbol] ?? '', look: `${m.symbol === 'ring' || m.symbol === 'bridge' ? 'thick' : 'stroke'} ${look}` }];
}

const CROWN = 'M2 36H38V72H2ZM2 36L12 46H28L38 36M2 72L12 62H28L38 72M12 46V62M28 46V62';
/** It is not there any more, or was never. */
const isGone = (marks: readonly ToothMark[]) => marks.some((m) => m.slot === 'presence' && m.layer !== 'planned' && ['cross', 'bridge', 'screw'].includes(m.symbol));
/** One tooth to draw elsewhere, such as on paper: 40 x 76, as in the upper jaw. */
export const toothDrawing = (tooth: number, marks: readonly ToothMark[]) => ({
  root: twoRoots(tooth) ? ROOTS.two : ROOTS.one, crown: CROWN, gone: isGone(marks),
  shapes: marks.flatMap((m) => shapes(tooth, m).map(({ d, look }) => ({ d, look: look.split(' ')[0] as 'area' | 'tint' | 'stroke' | 'thick', layer: m.layer, finding: m.finding }))),
});

/**
 * The teeth as the dentist sees them (docs 7.5). Tap teeth to choose them; arrow keys go from tooth to
 * tooth, Space chooses. What is chosen and what a tooth has is also in its name, so nothing is told by
 * colour alone.
 */
@Component({
  selector: 'rc-tooth-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="scroll"><div class="chart" role="group" [attr.aria-label]="label()">
      @for (r of rows(); track r.name) {
        <div class="row" [class.small]="r.teeth.length === 10">
          @for (t of r.teeth; track t.tooth) {
            <button type="button" [attr.data-tooth]="t.tooth" [tabindex]="t.tooth === stop() ? 0 : -1" [attr.aria-pressed]="chosen().includes(t.tooth)" [attr.aria-label]="t.name" [class.lower]="!t.upper"
              (click)="toggled.emit(t.tooth)" (focus)="at.set(t.tooth)" (keydown)="key($event, t.tooth)">
              <svg viewBox="0 0 40 76" aria-hidden="true"><g [attr.transform]="t.upper ? null : 'matrix(1 0 0 -1 0 76)'">
                <g [class.gone]="t.gone"><path class="base" [attr.d]="t.root" /><path class="base" [attr.d]="crown" /></g>
                @for (s of t.shapes; track $index) {<path [attr.class]="s.look" [attr.d]="s.d" />}
              </g></svg>
              <span aria-hidden="true">{{ t.number }}</span>
            </button>
          }
        </div>
      }
    </div></div>
  `,
  styles: `
    :host { display: block; min-inline-size: 0; } /* scrolls inside itself, also in a grid */
    .scroll { overflow-x: auto; } .chart { display: grid; gap: var(--rc-space-2); min-inline-size: calc(16 * var(--rc-target) + 4px); max-inline-size: 60rem; padding: 2px; }
    .row { position: relative; display: grid; grid-template-columns: repeat(16, minmax(var(--rc-target), 1fr)); } .row::after { position: absolute; inset-block: 0; inset-inline-start: 50%; border-inline-start: 1px solid var(--rc-border-strong); content: ''; } .small > :first-child { grid-column-start: 4; }
    button { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 3px 2px; border: 2px solid transparent; border-radius: var(--rc-radius); background: none; color: var(--rc-text); font: inherit; font-size: var(--rc-text-sm); font-variant-numeric: tabular-nums; cursor: pointer; }
    button.lower { flex-direction: column-reverse; }
    button:hover { background: var(--rc-surface); } button[aria-pressed='true'] { border-color: var(--rc-brand); background: var(--rc-brand-soft); font-weight: 700; }
    button:focus-visible { outline: 3px solid var(--rc-brand); outline-offset: -1px; }
    svg { inline-size: 100%; max-inline-size: 3rem; } path { fill: none; stroke-linecap: round; stroke-linejoin: round; }
    .base { fill: var(--rc-surface-raised); stroke: var(--rc-border-strong); stroke-width: 1; } .gone { opacity: 0.35; }
    .there { --ink: var(--rc-info); } .there.finding { --ink: var(--rc-danger); } .planned { --ink: var(--rc-warning); } .today { --ink: var(--rc-success); }
    .area { fill: var(--ink); stroke: var(--ink); stroke-width: 1; } .tint { stroke: var(--ink); stroke-width: 1.5; } .stroke { stroke: var(--ink); stroke-width: 2.5; } .thick { stroke: var(--ink); stroke-width: 4; }
    .planned { stroke: var(--ink); stroke-dasharray: 3 3.5; } .area.planned { fill: none; stroke-width: 2.5; }
    @media (forced-colors: active) { button[aria-pressed='true'] { outline: 3px solid Highlight; } .there, .planned, .today { --ink: CanvasText; } }
  `,
})
export class ToothChart {
  readonly label = input.required<string>();
  readonly dentition = input<Dentition>('adult');
  readonly numbering = input<Numbering>('fdi');
  readonly marks = input<ReadonlyMap<number, readonly ToothMark[]>>(new Map());
  /** The name of a tooth in words: "upper right first molar". */
  readonly describe = input.required<(tooth: number) => string>();
  /** Kept by the page: this only says which tooth was tapped, so there is one selection and never an old copy of it. */
  readonly chosen = input<readonly number[]>([]);
  readonly toggled = output<number>();
  protected readonly at = signal<number | null>(null);
  protected readonly crown = CROWN;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  private readonly shown = computed(() => {
    const d = this.dentition(), names = d === 'adult' ? (['adultUpper', 'adultLower'] as const) : d === 'primary' ? (['primaryUpper', 'primaryLower'] as const) : (['adultUpper', 'primaryUpper', 'primaryLower', 'adultLower'] as const);
    return names.map((name) => ({ name, teeth: ARCHES[name] }));
  });
  /** One stop for the Tab key; the arrow keys do the rest. */
  protected readonly stop = computed(() => { const all = this.shown().flatMap((r) => r.teeth), at = this.at(); return at !== null && all.includes(at) ? at : (all.find((t) => this.chosen().includes(t)) ?? all[0]); });
  protected readonly rows = computed(() => this.shown().map(({ name, teeth }) => ({
    name, teeth: teeth.map((tooth) => {
      const marks = this.marks().get(tooth) ?? [], number = toothLabel(tooth, this.numbering());
      return {
        tooth, number, upper: isUpper(tooth), root: twoRoots(tooth) ? ROOTS.two : ROOTS.one,
        gone: isGone(marks),
        shapes: marks.flatMap((m) => shapes(tooth, m)), name: [`${number}, ${this.describe()(tooth)}`, ...marks.map((m) => m.label)].join('; '),
      };
    }),
  })));

  protected key(e: KeyboardEvent, tooth: number): void {
    const rows = this.shown(), r = rows.findIndex((x) => x.teeth.includes(tooth)), row = rows[r].teeth, i = row.indexOf(tooth);
    const beside = (to: readonly number[] | undefined) => to?.[Math.min(to.length - 1, Math.max(0, i + (to.length - row.length) / 2))];
    const next = { ArrowLeft: row[i - 1], ArrowRight: row[i + 1], ArrowUp: beside(rows[r - 1]?.teeth), ArrowDown: beside(rows[r + 1]?.teeth), Home: row[0], End: row.at(-1) }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    this.at.set(next);
    this.host.querySelector<HTMLElement>(`[data-tooth="${next}"]`)?.focus();
  }
}
