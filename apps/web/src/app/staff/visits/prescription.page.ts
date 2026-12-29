import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { RxView } from '@rivecore/web-paper';
import { ClinicStore } from '../clinic.store';
import { ClinicalApi } from '../clinical-api';
import { DirectionsPipe } from '../clinical/clinical-text';
import { RxPrint } from '../clinical/rx-print';
import { AgePipe } from '../patients/patient-text';

/** A prescription as the patient takes it to the pharmacy, in the clinic's design (docs 5.6). */
@Component({
  selector: 'rc-prescription-page',
  imports: [Icon, LoadState, RouterLink, RxView, TranslatePipe],
  providers: [AgePipe, DirectionsPipe, RxPrint],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      <rc-rx-view [paper]="d.paper" [file]="d.paper.title">@if (store.can('emr.view')) {<a rxActions class="rc-btn" [routerLink]="['/visits', d.encounterId]"><rc-icon name="back" />{{ 'staff.consult.back' | t }}</a>}</rc-rx-view>
    }
  `,
})
export default class PrescriptionPage {
  readonly id = input.required<string>();
  private readonly api = inject(ClinicalApi);
  private readonly print = inject(RxPrint);
  protected readonly store = inject(ClinicStore);
  protected readonly data = resource({ params: () => this.id(), loader: async ({ params }) => { const r = await this.api.prescription(params); return { encounterId: r.encounterId, paper: await this.print.of(r) }; } });
}
