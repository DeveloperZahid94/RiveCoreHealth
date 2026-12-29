import { ChangeDetectionStrategy, Component, effect, inject, resource } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Alert, Field, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { injectNotices, refill, toggle } from './shared';

/** How appointments are booked and what patients hear about them. */
@Component({
  selector: 'rc-booking-settings-page',
  imports: [Alert, Field, InputDirective, LoadState, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'staff.booking.title' | t }}</h1>
    <rc-load-state [of]="settings" />
    @if (settings.hasValue()) {
      <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save(settings.value().version)" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="rc-fields"><rc-field [label]="'staff.booking.step' | t" [hint]="'staff.booking.stepHint' | t"><select rcInput formControlName="slotMinutes">@for (n of steps; track n) {<option [ngValue]="n">{{ 'staff.minutes' | t: { n } }}</option>}</select></rc-field></div>
        <fieldset class="rc-group">
          <legend>{{ 'staff.booking.patients' | t }}</legend>
          <label class="rc-check"><input type="checkbox" formControlName="emails" />{{ 'staff.booking.emails' | t }}</label>
          @if (clinic.whatsapp()) {<label class="rc-check"><input type="checkbox" formControlName="whatsapp" />{{ 'staff.booking.whatsapp' | t }}</label>}
          <label class="rc-check"><input type="checkbox" formControlName="recallEmails" />{{ 'staff.booking.recallEmails' | t }}</label>
          <p class="rc-muted">{{ 'staff.booking.emailsText' | t }}</p>
        </fieldset>
        <fieldset class="rc-group">
          <legend>{{ 'staff.booking.reminders' | t }}</legend>
          <div class="rc-fields">@for (h of hours; track h.n) {<label class="rc-check"><input type="checkbox" [checked]="form.controls.reminderHours.value.includes(h.n)" (change)="toggle(form.controls.reminderHours, h.n, $any($event.target).checked)" />{{ h.label | t }}</label>}</div>
        </fieldset>
        <fieldset class="rc-group">
          <legend>{{ 'staff.booking.team' | t }}</legend>
          <label class="rc-check"><input type="checkbox" formControlName="daySheet" />{{ 'staff.booking.daySheet' | t }}</label>
          <label class="rc-check"><input type="checkbox" formControlName="noShow" />{{ 'staff.booking.noShow' | t }}</label>
        </fieldset>
        <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button></div>
      </form>
    }
  `,
  styles: `:host { display: block; }`,
})
export default class BookingSettingsPage {
  private readonly api = inject(ClinicApi);
  protected readonly clinic = inject(ClinicStore);
  private readonly notices = injectNotices();
  protected readonly toggle = toggle;
  protected readonly steps = [5, 10, 15, 20, 30, 60];
  protected readonly hours = [{ n: 72, label: 'staff.booking.days3' }, { n: 48, label: 'staff.booking.days2' }, { n: 24, label: 'staff.booking.day1' }, { n: 2, label: 'staff.booking.hours2' }];
  protected readonly settings = resource({ loader: () => this.api.settings() });
  protected readonly form = inject(NonNullableFormBuilder).group({ slotMinutes: [15], emails: [true], whatsapp: [true], recallEmails: [false], reminderHours: [[] as number[]], daySheet: [false], noShow: [false] });
  protected readonly state = new FormState(this.form);

  constructor() {
    protectUnsaved(() => this.form.dirty);
    effect(() => {
      if (this.settings.hasValue()) refill(this.form, this.settings.value().booking);
    });
  }
  protected async save(version: number): Promise<void> {
    if (!(await this.state.submit(() => this.api.saveSettings('booking', version, this.form.getRawValue())))) return;
    this.notices.saved();
    this.settings.reload();
  }
}
