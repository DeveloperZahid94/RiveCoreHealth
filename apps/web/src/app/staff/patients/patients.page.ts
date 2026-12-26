import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from '../clinic.store';
import { PatientFinder } from './patient-finder';

@Component({
  selector: 'rc-patients-page',
  imports: [Icon, PatientFinder, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head">
      <h1 class="rc-page-title">{{ 'staff.nav.patients' | t }}</h1>
      @if (store.can('patient.manage')) {<a class="rc-btn rc-btn-primary" routerLink="/patients/new"><rc-icon name="plus" />{{ 'staff.patients.new' | t }}</a>}
    </div>
    <rc-patient-finder [newest]="true" />
  `,
  styles: `:host { display: block; max-inline-size: 60rem; }`,
})
export default class PatientsPage {
  protected readonly store = inject(ClinicStore);
}
