import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, resource, untracked } from '@angular/core';
import type { Encounter, PlanItem, Service } from '@rivecore/contracts';
import { type Surface, toothText } from '@rivecore/domain';
import { Combobox, type ComboOption, Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { BranchStore } from '../branch.store';
import { DentalApi } from '../dental-api';
import { onLiveChange } from '../live';
import { PatientStore } from '../patients/patient.store';
import { plannedOn } from './dental-text';
import { Findings } from './findings';
import { ToothBoard } from './tooth-board';
import { ToothChoice } from './tooth-choice';

export type Procedure = Encounter['procedures'][number];

/** The teeth during a visit: record what is found, and note what is done today, planned or not. */
@Component({
  selector: 'rc-visit-teeth',
  imports: [Combobox, Findings, Icon, LoadState, ToothBoard, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details class="rc-card" open><summary><h2>{{ 'staff.dental.chart' | t }}</h2></summary>
      <rc-load-state [of]="data" />
      @if (data.hasValue() && patients.patient()) {
        @let c = data.value(); @let v = visit();
        <div class="rc-stack">
          <rc-tooth-board [chart]="c" [birthDate]="patients.patient()!.birthDate" [planned]="planned()" [work]="today()" [surfaced]="v.writing" [choice]="choice">
            @if (v.writing) {
              <rc-combobox [label]="'staff.dental.doneToday' | t" [placeholder]="'staff.plan.search' | t" [search]="findService()" (picked)="treat($any($event))" />
              <rc-findings [chart]="c" [patientId]="v.patientId" [visit]="v" [choice]="choice" (recorded)="recorded()" />
            }
          </rc-tooth-board>
          @if (v.writing && agreed().length) {
            <section><h3>{{ 'staff.dental.fromPlan' | t }}</h3><ul>
              @for (i of agreed(); track i.id) {<li><span>{{ i.name }}@if (i.toothText) {, {{ i.toothText }}}</span><button type="button" class="rc-btn" [attr.aria-label]="('staff.dental.doToday' | t) + ': ' + i.name + ' ' + (i.toothText ?? '')" (click)="fromPlan(i)"><rc-icon name="check" />{{ 'staff.dental.doToday' | t }}</button></li>}</ul></section>
          }
        </div>
      }
    </details>
  `,
  styles: `
    :host { display: block; margin-block-end: var(--rc-space-4); } details { padding: var(--rc-space-4); } summary { min-block-size: var(--rc-target); align-content: center; cursor: pointer; } h2 { display: inline; font-size: var(--rc-text-lg); } h3 { margin-block-end: var(--rc-space-2); font-size: var(--rc-text-md); }
    ul { display: grid; gap: var(--rc-space-2); margin: 0; padding: 0; list-style: none; } li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-3); } li span { flex: 0 1 24rem; overflow-wrap: anywhere; }
  `,
})
export class VisitTeeth {
  readonly visit = input.required<Encounter>();
  /** As written in the note, saved or not. */
  readonly procedures = input.required<readonly Procedure[]>();
  readonly services = input.required<readonly Service[]>();
  readonly findService = input.required<(text: string) => Promise<ComboOption<Service>[]>>();
  readonly added = output<Procedure[]>();
  protected readonly patients = inject(PatientStore);
  private readonly api = inject(DentalApi);
  protected readonly data = resource({ params: () => this.visit().patientId, loader: ({ params }) => this.api.chart(params) });
  protected readonly choice = new ToothChoice();

  private readonly open = computed(() => {
    const used = new Set(this.visit().status === 'open' ? this.procedures().map((p) => p.planItemId) : []);
    return this.data.hasValue() ? this.data.value().plans.map((p) => ({ ...p, items: p.items.filter((i) => !used.has(i.id)) })) : [];
  });
  protected readonly planned = computed(() => plannedOn(this.open(), null));
  protected readonly agreed = computed(() => this.open().filter((p) => p.status === 'accepted' || p.status === 'in_progress').flatMap((p) => p.items).filter((i) => !i.doneOn));
  protected readonly today = computed(() => (this.visit().status === 'open' ? this.procedures().map((p) => ({ tooth: p.tooth, surfaces: p.surfaces, name: p.service, chartCode: this.services().find((s) => s.id === p.serviceId)?.chartCode ?? null })) : []));

  constructor() {
    // Once the visit is signed its treatments are on the chart. Reloading keeps what is on the screen until then.
    const signed = computed(() => this.visit().status === 'signed');
    effect(() => {
      if (signed()) untracked(() => this.data.reload());
    });
    const mine = inject(BranchStore).all;
    onLiveChange(computed(() => mine().find((b) => b.id === this.visit().branchId)?.id), ['dental.changed'], () => this.data.reload());
  }
  private text = (tooth: number, surfaces: readonly Surface[]) => toothText(tooth, surfaces, this.data.value()?.numbering ?? 'fdi');
  protected treat(s: Service): void {
    const surfaces = this.choice.surfaces();
    this.added.emit(this.choice.teeth().map((tooth) => ({ serviceId: s.id, service: s.name, quantity: 1, note: null, tooth, surfaces: [...surfaces], planItemId: null, toothText: this.text(tooth, surfaces) })));
    this.choice.clear();
  }
  protected fromPlan(i: PlanItem): void {
    this.added.emit([{ serviceId: i.serviceId, service: i.name, quantity: i.quantity, note: null, tooth: i.tooth, surfaces: i.surfaces, planItemId: i.id, toothText: i.toothText }]);
  }
  protected recorded(): void {
    this.choice.surfaces.set([]);
    this.data.reload();
  }
}
