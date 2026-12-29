import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal } from '@angular/core';
import type { DentalChart } from '@rivecore/contracts';
import { ageOn, type Dentition, dentitionAt, isPrimary, type Surface, SURFACES, toothLabel } from '@rivecore/domain';
import { ToothChart } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { today } from '../patients/patient-text';
import { surfaceLabel, toothMarks, toothName, type ToothWork } from './dental-text';
import type { ToothChoice } from './tooth-choice';

const VIEWS: readonly { view: Dentition; label: string }[] = [{ view: 'adult', label: 'staff.dental.adult' }, { view: 'primary', label: 'staff.dental.primary' }, { view: 'mixed', label: 'staff.dental.mixed' }];

/** The chart of a patient, which teeth and surfaces are chosen, and what the drawing means. What to do with them is put inside. */
@Component({
  selector: 'rc-tooth-board',
  imports: [ToothChart, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-segment" role="group" [attr.aria-label]="'staff.dental.view' | t">@for (v of views; track v.view) {<button type="button" class="rc-btn" [attr.aria-pressed]="view() === v.view" (click)="show(v.view)">{{ v.label | t }}</button>}</div>
    <rc-tooth-chart [label]="'staff.dental.chart' | t" [dentition]="view()" [numbering]="chart().numbering" [marks]="marks()" [describe]="describe" [chosen]="choice().teeth()" (toggled)="choice().toggle($event)" />
    <ul class="legend">
      <li><i class="there"></i>{{ 'staff.dental.there' | t }}</li><li><i class="finding"></i>{{ 'staff.dental.finding' | t }}</li><li><i class="planned"></i>{{ 'staff.dental.planned' | t }}</li>
      @if (work().length) {<li><i class="today"></i>{{ 'staff.dental.today' | t }}</li>}
    </ul>
    @if (choice().teeth().length) {
      <div class="chosen rc-stack">
        <div class="rc-row"><strong aria-live="polite">{{ 'staff.dental.chosen' | t: { teeth: names() } }}</strong><button type="button" class="rc-btn rc-btn-quiet" (click)="choice().clear()">{{ 'staff.dental.clear' | t }}</button></div>
        @if (surfaced()) {
          <div class="rc-row" role="group" [attr.aria-label]="'staff.dental.surfaces' | t">@for (s of surfaceList; track s) {<button type="button" class="rc-btn" [attr.aria-pressed]="choice().surfaces().includes(s)" (click)="choice().flip(s)">{{ surface(s) | t }}</button>}</div>
        }
        <ng-content />
      </div>
    } @else if (surfaced()) {<p class="rc-muted">{{ 'staff.dental.chooseTeeth' | t }}</p>}
  `,
  styles: `
    .legend { display: flex; flex-wrap: wrap; gap: var(--rc-space-1) var(--rc-space-4); margin: 0; padding: 0; color: var(--rc-text-muted); font-size: var(--rc-text-sm); list-style: none; }
    .legend li { display: flex; align-items: center; gap: var(--rc-space-2); } i { inline-size: 1.25rem; block-size: 0.875rem; border: 2px solid var(--ink); border-radius: 2px; background: var(--ink); }
    .there { --ink: var(--rc-info); } .finding { --ink: var(--rc-danger); } .planned { --ink: var(--rc-warning); border-style: dashed; background: none; } .today { --ink: var(--rc-success); }
    @media (forced-colors: active) { i { forced-color-adjust: none; } .there { --ink: CanvasText; } }
    .chosen { padding: var(--rc-space-3); border: 1px solid var(--rc-border); border-radius: var(--rc-radius); background: var(--rc-surface); } .rc-row { gap: var(--rc-space-2); }
  `,
})
export class ToothBoard {
  readonly chart = input.required<DentalChart>();
  readonly birthDate = input.required<string>();
  /** The chart as it was on this day; null is now. */
  readonly day = input<string | null>(null);
  readonly planned = input<readonly ToothWork[]>([]);
  readonly work = input<readonly ToothWork[]>([]);
  /** Surfaces matter: something can be recorded or added. */
  readonly surfaced = input(false);
  readonly choice = input.required<ToothChoice>();
  protected readonly views = VIEWS;
  protected readonly surfaceList = SURFACES;
  private readonly i18n = inject(I18n);
  protected readonly describe = (tooth: number) => toothName(this.i18n, tooth);

  /** By age, but never hiding a tooth that has something on it. */
  protected readonly view = linkedSignal<Dentition, Dentition>({
    source: () => {
      const day = today(), born = this.birthDate(), age = born > day ? 0 : ageOn(born, day), years = typeof age === 'number' ? age : age.unit === 'years' ? age.value : 0;
      const start = dentitionAt(years), primary = [...this.marks().keys()].map(isPrimary);
      return (start === 'adult' && primary.includes(true)) || (start === 'primary' && primary.includes(false)) ? 'mixed' : start;
    },
    computation: (view) => view,
  });
  protected readonly marks = computed(() => toothMarks(this.chart(), this.day(), this.planned(), this.work(), this.i18n));
  protected readonly names = computed(() => this.choice().teeth().map((t) => toothLabel(t, this.chart().numbering)).join(', '));
  protected surface = (s: Surface) => surfaceLabel(s, this.choice().teeth());

  protected show(view: Dentition): void {
    this.view.set(view);
    this.choice().teeth.update((all) => all.filter((t) => view === 'mixed' || isPrimary(t) === (view === 'primary')));
  }
}
