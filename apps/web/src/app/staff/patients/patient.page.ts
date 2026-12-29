import { ChangeDetectionStrategy, Component, effect, inject, input } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Alert, LoadState, Tab } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { FormBuilder } from '@angular/forms';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { PatientApi } from '../patient-api';
import { PatientBanner } from './patient-banner';
import { PatientStore } from './patient.store';

/** One patient, one place: the banner stays, the pages change below it (docs 7.4). */
@Component({
  selector: 'rc-patient-page',
  imports: [Alert, LoadState, PatientBanner, RouterLink, RouterLinkActive, RouterOutlet, Tab, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-load-state [of]="store.data" />
    @if (store.patient(); as p) {
      <rc-patient-banner [patient]="p" />
      @if (p.mergedInto; as m) {
        <rc-alert kind="warning">{{ 'staff.merge.isMerged' | t }} <a [routerLink]="['/patients', m.id]">{{ m.fullName }} ({{ m.mrn }})</a>
          @if (clinic.can('patient.merge')) {<button type="button" class="rc-btn undo" [disabled]="undoing.busy()" (click)="unmerge(p.id)">{{ 'staff.merge.undo' | t }}</button>}</rc-alert>
        @if (undoing.summary()) {<rc-alert>{{ undoing.summary() }}</rc-alert>}
      }
      <nav class="rc-tabs" [attr.aria-label]="'staff.patient.pages' | t">
        <a [routerLink]="['/patients', p.id]" rcTab routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: true }">{{ 'staff.patient.overview' | t }}</a>
        @if (clinic.reads()) {<a [routerLink]="['/patients', p.id, 'visits']" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.visits.title' | t }}</a>}
        @if (clinic.charts()) {<a [routerLink]="['/patients', p.id, 'dental']" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.patient.dental' | t }}</a>}
        @if (clinic.schedules()) {<a [routerLink]="['/patients', p.id, 'appointments']" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.nav.appointments' | t }}</a>}
        @if (clinic.bills()) {<a [routerLink]="['/patients', p.id, 'billing']" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.nav.billing' | t }}</a>}
        <a [routerLink]="['/patients', p.id, 'documents']" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.documents.title' | t }}</a>
        <a [routerLink]="['/patients', p.id, 'details']" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'staff.patient.details' | t }}</a>
      </nav>
      <router-outlet />
    }
  `,
  styles: `:host { display: block; max-inline-size: 80rem; } rc-alert { display: block; margin-block-end: var(--rc-space-4); } .undo { margin-inline-start: var(--rc-space-3); }`,
})
export default class PatientPage {
  readonly id = input.required<string>();
  protected readonly store = inject(PatientStore);
  protected readonly clinic = inject(ClinicStore);
  protected readonly undoing = new FormState(inject(FormBuilder).group({}));
  private readonly api = inject(PatientApi);
  private readonly notices = injectSaved();

  constructor() {
    effect(() => this.store.id.set(this.id()));
  }
  protected async unmerge(id: string): Promise<void> {
    if ((await this.undoing.submit(() => this.api.unmerge(id))) === undefined) return;
    this.notices.saved();
    this.store.data.reload();
  }
}
