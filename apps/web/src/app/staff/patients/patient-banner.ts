import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Patient } from '@rivecore/contracts';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { MoneyPipe } from '../money';
import { PrivateImage } from '../private-image';
import { AgePipe, PATIENT_STATUS_LABEL, SEX_LABEL } from './patient-text';

/** Who this is and what must not be missed. On every screen that shows a patient (C-3, U-8). */
@Component({
  selector: 'rc-patient-banner',
  imports: [AgePipe, DatePipe, DayPipe, Icon, MoneyPipe, PrivateImage, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'group', '[attr.aria-label]': 'patient().fullName' },
  template: `
    @let p = patient();
    <rc-private-image [path]="p.hasPhoto ? 'patients/' + p.id + '/photo' : null" [version]="p.version" />
    <div class="who">
      <h1>{{ p.fullName }}</h1>
      <p>{{ sexLabel[p.sex] | t }}, {{ p.birthDate | age: p.birthEstimated }}@if (!p.birthEstimated) { ({{ p.birthDate | date: 'd MMM y' }})}</p>
      <p class="rc-muted">{{ p.mrn }} · {{ p.phone }}</p>
      @if (p.nextAppointment; as n) {<p class="rc-muted">{{ 'staff.patient.next' | t: { when: (n.day | day) + ', ' + n.time } }}</p>}
    </div>
    <div class="warnings">
      @for (a of allergies(); track a.id) {<span class="rc-badge rc-badge-clinical"><rc-icon name="alert" />{{ 'staff.patient.allergyTo' | t: { name: a.name } }}</span>}
      @empty {<span class="rc-badge" [class.rc-badge-warning]="!p.noKnownAllergies">{{ (p.noKnownAllergies ? 'staff.patient.noAllergies' : 'staff.patient.allergiesNotAsked') | t }}</span>}
      @for (a of alerts(); track a.id) {<span class="rc-badge rc-badge-warning"><rc-icon name="info" />{{ a.name }}</span>}
      @if (owes(); as amount) {<a class="rc-badge rc-badge-warning" [routerLink]="['/patients', p.id, 'billing']"><rc-icon name="money" />{{ (p.balance?.startsWith('-') ? 'staff.patient.credit' : 'staff.patient.owes') | t: { amount: (amount | money) } }}</a>}
      @if (p.restricted) {<span class="rc-badge"><rc-icon name="lock" />{{ 'staff.patient.restricted' | t }}</span>}
      @if (p.status !== 'active') {<span class="rc-badge">{{ statusLabel[p.status] | t }}</span>}
    </div>
  `,
  styles: `
    :host { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-3) var(--rc-space-4); margin-block-end: var(--rc-space-4); padding: var(--rc-space-4); background: var(--rc-surface-raised); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); box-shadow: var(--rc-shadow-1); }
    .who { flex: 1 1 14rem; min-inline-size: 0; }
    h1 { font-size: var(--rc-text-lg); font-weight: 700; overflow-wrap: anywhere; }
    .warnings { display: flex; flex: 1 1 14rem; flex-wrap: wrap; gap: var(--rc-space-2); }
    a.rc-badge { min-block-size: 1.75rem; }
    .rc-badge { white-space: normal; overflow-wrap: anywhere; font-size: var(--rc-text-sm); }
  `,
})
export class PatientBanner {
  readonly patient = input.required<Patient>();
  protected readonly sexLabel = SEX_LABEL;
  protected readonly statusLabel = PATIENT_STATUS_LABEL;
  /** Without its sign; empty when nothing is open or the person does not work with invoices. */
  protected readonly owes = computed(() => { const b = this.patient().balance?.replace('-', ''); return b === '0.00' ? '' : b; });
  protected readonly allergies = computed(() => this.patient().health.filter((h) => h.kind === 'allergy' && !h.ended));
  protected readonly alerts = computed(() => this.patient().health.filter((h) => h.kind === 'alert' && !h.ended));
}
