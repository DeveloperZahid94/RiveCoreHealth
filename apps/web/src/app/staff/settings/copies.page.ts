import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from '../clinic.store';
import { CopiesView } from '../copies/copies';

@Component({
  selector: 'rc-copies-page',
  imports: [CopiesView, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<h1 class="rc-page-title">{{ 'staff.copies.title' | t }}</h1><rc-copies [patients]="store.can('patient.view')" />`,
})
export default class CopiesPage {
  protected readonly store = inject(ClinicStore);
}
