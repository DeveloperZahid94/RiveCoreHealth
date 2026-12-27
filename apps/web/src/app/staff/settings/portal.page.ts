import { ChangeDetectionStrategy, Component, computed, effect, inject, resource } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Alert, Field, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { injectNotices, orNull, refill } from './shared';

const whole = (value: number, min: number, max: number) => [value, [Validators.required, Validators.min(min), Validators.max(max)]] as [number, ValidatorFn[]];

/** Opens the patient portal and sets its rules (docs 5.8). */
@Component({
  selector: 'rc-portal-settings-page',
  imports: [Alert, Field, InputDirective, LoadState, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'staff.portal.title' | t }}</h1>
    <rc-load-state [of]="settings" />
    @if (settings.hasValue()) {
      <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save(settings.value().version)" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div><label class="rc-check"><input type="checkbox" formControlName="open" />{{ 'staff.portal.open' | t }}</label>
          <p class="rc-muted">{{ 'staff.portal.openText' | t }}</p>
          @if (settings.value().portal.open) {<p>{{ 'staff.portal.address' | t }} <a [href]="address()" target="_blank" rel="noopener">{{ address() }}</a></p>}</div>
        <p>{{ 'staff.portal.choose' | t }} <a routerLink="/settings/branches">{{ 'staff.branches.title' | t }}</a>, <a routerLink="/settings/services">{{ 'staff.services.title' | t }}</a>, <a routerLink="/settings/staff">{{ 'staff.people.title' | t }}</a></p>
        <div><label class="rc-check"><input type="checkbox" formControlName="approval" />{{ 'staff.portal.approval' | t }}</label>
          <label class="rc-check"><input type="checkbox" formControlName="prices" />{{ 'staff.portal.prices' | t }}</label></div>
        <div class="rc-fields">
          <rc-field [label]="'staff.portal.notice' | t" [hint]="'staff.portal.noticeHint' | t" [error]="state.error('noticeHours')" [required]="true"><input rcInput type="number" min="0" max="168" formControlName="noticeHours" /></rc-field>
          <rc-field [label]="'staff.portal.ahead' | t" [error]="state.error('daysAhead')" [required]="true"><input rcInput type="number" min="1" max="365" formControlName="daysAhead" /></rc-field>
          <rc-field [label]="'staff.portal.cancel' | t" [hint]="'staff.portal.cancelHint' | t" [error]="state.error('cancelHours')" [required]="true"><input rcInput type="number" min="0" max="168" formControlName="cancelHours" /></rc-field>
          <rc-field [label]="'staff.portal.daily' | t" [error]="state.error('dailyLimit')" [required]="true"><input rcInput type="number" min="1" max="10" formControlName="dailyLimit" /></rc-field>
          <rc-field [label]="'staff.portal.age' | t" [hint]="'staff.portal.ageHint' | t" [error]="state.error('guardianAge')"><input rcInput type="number" min="10" max="25" formControlName="guardianAge" /></rc-field>
        </div>
        <rc-field [label]="'staff.portal.policy' | t" [hint]="'staff.portal.policyHint' | t" [error]="state.error('policy')"><textarea rcInput rows="4" maxlength="1000" formControlName="policy"></textarea></rc-field>
        <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button></div>
      </form>
    }
  `,
  styles: `:host { display: block; max-inline-size: 48rem; } a { overflow-wrap: anywhere; }`,
})
export default class PortalSettingsPage {
  private readonly api = inject(ClinicApi);
  private readonly store = inject(ClinicStore);
  private readonly notices = injectNotices();
  protected readonly address = computed(() => `${location.origin}/c/${this.store.clinic()?.slug ?? ''}`);
  protected readonly settings = resource({ loader: () => this.api.settings() });
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({
    open: [false], approval: [false], prices: [false], noticeHours: this.fb.control(...whole(2, 0, 168)), daysAhead: this.fb.control(...whole(60, 1, 365)), cancelHours: this.fb.control(...whole(24, 0, 168)), dailyLimit: this.fb.control(...whole(2, 1, 10)),
    guardianAge: [18 as number | null, [Validators.min(10), Validators.max(25)]], policy: [''],
  });
  protected readonly state = new FormState(this.form);

  constructor() {
    protectUnsaved(() => this.form.dirty);
    effect(() => {
      if (!this.settings.hasValue()) return;
      const { portal } = this.settings.value();
      refill(this.form, { ...portal, policy: portal.policy ?? '' });
    });
  }
  protected async save(version: number): Promise<void> {
    const v = this.form.getRawValue();
    if (!(await this.state.submit(() => this.api.saveSettings('portal', version, { ...v, guardianAge: v.guardianAge || null, policy: orNull(v.policy) })))) return;
    this.notices.saved();
    this.settings.reload();
  }
}
