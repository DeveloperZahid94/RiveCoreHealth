import { ChangeDetectionStrategy, Component, computed, effect, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { Paper } from '../clinical/paper';
import { DentalApi } from '../dental-api';
import { PatientStore } from '../patients/patient.store';
import { PlanItems } from './plan-items';

/** The estimate the patient takes home and signs. */
@Component({
  selector: 'rc-plan-print-page',
  imports: [DayPipe, Icon, LoadState, Paper, PlanItems, RouterLink, TranslatePipe],
  providers: [PatientStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-load-state [of]="data" /><rc-load-state [of]="store.data" />
    @if (data.hasValue() && store.patient()) {
      @let p = data.value();
      <rc-paper [heading]="'staff.plan.estimate' | t" [head]="p.head" [patient]="store.patient()!">
        <a rcPaperActions class="rc-btn" [routerLink]="['/patients', p.patientId, 'dental']"><rc-icon name="back" />{{ 'staff.back' | t }}</a>
        <p><strong>{{ p.name }}</strong><br />{{ (p.presentedOn ?? p.day) | day }}</p>
        @if (p.note) {<p class="lines">{{ p.note }}</p>}
        <rc-plan-items [plan]="p" [progress]="done()" />
        <p class="rc-muted">{{ 'staff.plan.estimateText' | t }}</p>
        <div class="agree"><p>{{ 'staff.plan.agree' | t }}</p>
          @if (p.decidedBy && p.status !== 'declined') {<p>{{ 'staff.plan.agreedOn' | t: { day: (p.decidedOn! | day), name: p.decidedBy } }}</p>} @else {<div class="sign"><span>{{ 'staff.plan.signature' | t }}</span><span>{{ 'staff.plan.signedOn' | t }}</span></div>}</div>
      </rc-paper>
    }
  `,
  styles: `.lines { white-space: pre-line; } .agree { break-inside: avoid; } .sign { display: grid; grid-template-columns: 2fr 1fr; gap: var(--rc-space-6); margin-block-start: var(--rc-space-12, 3rem); } .sign span { padding-block-start: var(--rc-space-1); border-block-start: 1px solid var(--rc-text); font-size: var(--rc-text-sm); }`,
})
export default class PlanPrintPage {
  readonly id = input.required<string>();
  readonly plan = input.required<string>();
  protected readonly store = inject(PatientStore);
  private readonly api = inject(DentalApi);
  protected readonly data = resource({ params: () => this.plan(), loader: ({ params }) => this.api.plan(params) });
  protected readonly done = computed(() => this.data.hasValue() && this.data.value().items.some((i) => i.doneOn));

  constructor() {
    effect(() => this.store.id.set(this.id()));
  }
}
