import { ChangeDetectionStrategy, Component, effect, inject, resource } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Alert, Field, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { injectNotices, refill } from './shared';

/** When stock needs attention, and who hears about it. */
@Component({
  selector: 'rc-stock-settings-page',
  imports: [Alert, Field, InputDirective, LoadState, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'staff.stockRules.title' | t }}</h1>
    <rc-load-state [of]="settings" />
    @if (settings.hasValue()) {
      <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save(settings.value().version)" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'staff.stockRules.days' | t" [error]="state.error('expiryDays')" [required]="true"><input rcInput type="number" min="1" max="730" formControlName="expiryDays" /></rc-field>
        <div><label class="rc-check"><input type="checkbox" formControlName="digest" />{{ 'staff.stockRules.digest' | t }}</label><p class="rc-muted">{{ 'staff.stockRules.digestText' | t }}</p></div>
        <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button></div>
      </form>
    }
  `,
  styles: `:host { display: block; max-inline-size: 40rem; }`,
})
export default class StockSettingsPage {
  private readonly api = inject(ClinicApi);
  private readonly notices = injectNotices();
  protected readonly settings = resource({ loader: () => this.api.settings() });
  protected readonly form = inject(NonNullableFormBuilder).group({ expiryDays: [90, [Validators.required, Validators.min(1), Validators.max(730)]], digest: [false] });
  protected readonly state = new FormState(this.form);

  constructor() {
    protectUnsaved(() => this.form.dirty);
    effect(() => {
      if (this.settings.hasValue()) refill(this.form, this.settings.value().inventory);
    });
  }
  protected async save(version: number): Promise<void> {
    if (!(await this.state.submit(() => this.api.saveSettings('inventory', version, this.form.getRawValue())))) return;
    this.notices.saved();
    this.settings.reload();
  }
}
