import { ChangeDetectionStrategy, Component, computed, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { ClinicalApi } from '../clinical-api';
import { LETTER_LABEL } from '../clinical/clinical-text';
import { Paper } from '../clinical/paper';
import { VisitView } from '../clinical/visit-view';
import { PatientApi } from '../patient-api';

/** A visit summary, or one of its letters, on paper. */
@Component({
  selector: 'rc-visit-print-page',
  imports: [DayPipe, Icon, LoadState, Paper, RouterLink, TranslatePipe, VisitView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let v = data.value().visit;
      @if (letter()) {
        @if (found(); as l) {
          <rc-paper [heading]="label[l.kind] | t" [head]="l.head" [patient]="data.value().patient">
            <a rcPaperActions class="rc-btn" [routerLink]="['/visits', v.id]"><rc-icon name="back" />{{ 'staff.consult.back' | t }}</a>
            <p>{{ l.day | day: 'long' }}</p>@if (l.recipient) {<p>{{ l.recipient }}</p>}
            <p class="text">{{ l.body }}</p>
            @if (l.firstDay && l.lastDay) {<p>{{ 'staff.letter.days' | t: { from: (l.firstDay | day), to: (l.lastDay | day) } }}</p>}
          </rc-paper>
        }
      } @else {
        <rc-paper [heading]="'staff.paper.visit' | t" [head]="v.head" [patient]="data.value().patient" [signed]="v.status === 'signed'">
          <a rcPaperActions class="rc-btn" [routerLink]="['/visits', v.id]"><rc-icon name="back" />{{ 'staff.consult.back' | t }}</a>
          <rc-visit-view [visit]="v" />
        </rc-paper>
      }
    }
  `,
  styles: `.text { white-space: pre-line; overflow-wrap: anywhere; }`,
})
export default class VisitPrintPage {
  readonly id = input.required<string>();
  readonly letter = input<string>();
  private readonly api = inject(ClinicalApi);
  private readonly patients = inject(PatientApi);
  protected readonly label = LETTER_LABEL;
  protected readonly data = resource({
    params: () => this.id(),
    loader: async ({ params }) => { const visit = await this.api.visit(params); return { visit, patient: await this.patients.patient(visit.patientId) }; },
  });
  protected readonly found = computed(() => (this.data.hasValue() ? this.data.value().visit.letters.find((l) => l.id === this.letter()) : undefined));
}
