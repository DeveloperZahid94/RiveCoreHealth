import { ChangeDetectionStrategy, Component, computed, inject, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchStore } from '../branch.store';
import { DentalApi } from '../dental-api';
import { onLiveChange } from '../live';
import { PatientStore } from '../patients/patient.store';
import { chartDays, plannedOn } from './dental-text';
import { Findings } from './findings';
import { PlanCard } from './plan-card';
import { ToothBoard } from './tooth-board';
import { ToothChoice } from './tooth-choice';
import { ToothDetails } from './tooth-details';

/** The teeth of a patient, now and on any earlier day, and their treatment plans (docs 7.5). */
@Component({
  selector: 'rc-patient-dental',
  imports: [DayPipe, Findings, Icon, LoadState, PlanCard, RouterLink, ToothBoard, ToothDetails, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-load-state [of]="data" />
    @if (data.hasValue() && store.patient()) {
      @let c = data.value(); @let p = store.patient()!;
      <div class="rc-stack">
        <section class="rc-card rc-stack" aria-labelledby="t-chart">
          <div class="head"><h2 id="t-chart">{{ 'staff.dental.chart' | t }}</h2>
            @if (days().length > 1) {
              <label class="slider">{{ 'staff.dental.asOf' | t }}<input #range type="range" min="0" [max]="days().length" [value]="at() ?? days().length" [attr.aria-valuetext]="shownDay() ? (shownDay()! | day) : ('staff.dental.now' | t)" (input)="slide(+range.value)" />
                <output>{{ shownDay() ? (shownDay()! | day) : ('staff.dental.now' | t) }}</output></label>
            }</div>
          @if (shownDay(); as d) {<p class="past"><rc-icon name="clock" />{{ 'staff.dental.past' | t: { day: (d | day) } }}<button type="button" class="rc-btn" (click)="at.set(null)">{{ 'staff.dental.back' | t }}</button></p>}
          <rc-tooth-board [chart]="c" [birthDate]="p.birthDate" [day]="shownDay()" [planned]="planned()" [surfaced]="records()" [choice]="choice">
            @if (records()) {<rc-findings [chart]="c" [patientId]="p.id" [choice]="choice" (recorded)="recorded()" />}
          </rc-tooth-board>
          @if (choice.teeth().length === 1) {<rc-tooth-details [chart]="c" [tooth]="choice.teeth()[0]" [day]="shownDay()" [writes]="store.charts()" (changed)="data.reload()" />}
        </section>
        <section class="rc-stack" aria-labelledby="t-plans">
          <div class="head"><h2 id="t-plans">{{ 'staff.plan.title' | t }}</h2>@if (store.charts()) {<a class="rc-btn rc-btn-primary" [routerLink]="['/patients', p.id, 'dental', 'plan', 'new']"><rc-icon name="plus" />{{ 'staff.plan.add' | t }}</a>}</div>
          @for (x of c.plans; track x.id) {<rc-plan-card [plan]="x" [writes]="store.charts()" (changed)="data.reload()" />} @empty {<p class="rc-muted">{{ 'staff.plan.none' | t }}</p>}
        </section>
      </div>
    }
  `,
  styles: `
    .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--rc-space-3); } h2 { font-size: var(--rc-text-lg); }
    .slider { display: flex; flex: 0 1 26rem; flex-wrap: wrap; align-items: center; gap: var(--rc-space-1) var(--rc-space-3); } .slider input { flex: 1 1 8rem; min-block-size: var(--rc-target); accent-color: var(--rc-brand); } output { min-inline-size: 8.5rem; font-weight: 600; }
    .past { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-3); padding: var(--rc-space-2) var(--rc-space-3); border-inline-start: 4px solid var(--rc-warning); background: var(--rc-surface); }
  `,
})
export default class PatientDentalPage {
  protected readonly store = inject(PatientStore);
  private readonly api = inject(DentalApi);
  protected readonly data = resource({ params: () => this.store.id() || undefined, loader: ({ params }) => this.api.chart(params) });
  protected readonly choice = new ToothChoice();
  protected readonly days = computed(() => (this.data.hasValue() ? chartDays(this.data.value()) : []));
  /** The place on the slider; null is now, to the right of the last day. */
  protected readonly at = signal<number | null>(null);
  protected readonly shownDay = computed(() => { const at = this.at(); return at === null ? null : (this.days()[at] ?? null); });
  protected readonly planned = computed(() => (this.data.hasValue() ? plannedOn(this.data.value().plans, this.shownDay()) : []));
  /** What was found is written on the chart of now. */
  protected readonly records = computed(() => this.store.charts() && !this.shownDay());

  constructor() {
    onLiveChange(inject(BranchStore).id, ['dental.changed', 'visit.changed'], () => this.data.reload());
  }
  protected slide(place: number): void {
    this.at.set(place >= this.days().length ? null : place);
  }
  protected recorded(): void {
    this.choice.surfaces.set([]);
    this.data.reload();
  }
}
