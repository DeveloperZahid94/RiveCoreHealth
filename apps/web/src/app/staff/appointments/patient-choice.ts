import { ChangeDetectionStrategy, Component, inject, input, model } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from '../clinic.store';
import { PatientFinder } from '../patients/patient-finder';

export interface ChosenPatient {
  id: string;
  mrn: string;
  fullName: string;
}
/** A patient handed over by the page before, so that a name is never in an address (P-1). */
export const handedOver = (): ChosenPatient | null => (history.state as { patient?: ChosenPatient } | null)?.patient ?? null;

/** Who comes: found, or registered on the way. */
@Component({
  selector: 'rc-patient-choice',
  imports: [Icon, PatientFinder, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (patient(); as p) {
      <div class="rc-row"><p><strong>{{ p.fullName }}</strong>&ngsp;<span class="rc-muted">{{ p.mrn }}</span></p>
        <button type="button" class="rc-btn" (click)="patient.set(null)">{{ 'staff.book.otherPatient' | t }}</button></div>
    } @else {
      <rc-patient-finder [pick]="true" (picked)="patient.set($event)" />
      @if (store.can('patient.manage')) {<div><a class="rc-btn" routerLink="/patients/new" [queryParams]="{ next: next() }" [state]="carry()"><rc-icon name="plus" />{{ 'staff.book.newPatient' | t }}</a></div>}
    }
  `,
})
export class PatientChoice {
  readonly patient = model.required<ChosenPatient | null>();
  /** Where registration comes back to. */
  readonly next = input.required<'book' | 'walk-in'>();
  /** What was chosen here so far; registration hands it back. */
  readonly carry = input<Record<string, unknown>>({});
  protected readonly store = inject(ClinicStore);
}
