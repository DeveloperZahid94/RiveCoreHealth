import { ChangeDetectionStrategy, Component, effect, inject, resource } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import type { Numbering } from '@rivecore/domain';
import { Alert, Field, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { injectNotices, refill } from './shared';

/** How teeth are numbered. Only the display changes: records keep one numbering inside. */
@Component({
  selector: 'rc-dental-settings-page',
  imports: [Alert, Field, InputDirective, LoadState, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'staff.teeth.title' | t }}</h1>
    <rc-load-state [of]="settings" />
    @if (settings.hasValue()) {
      <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save(settings.value().version)" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'staff.teeth.numbering' | t" [hint]="'staff.teeth.hint' | t"><select rcInput formControlName="numbering"><option value="fdi">{{ 'staff.teeth.fdi' | t }}</option><option value="universal">{{ 'staff.teeth.universal' | t }}</option></select></rc-field>
        <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button></div>
      </form>
    }
  `,
  styles: `:host { display: block; max-inline-size: 40rem; }`,
})
export default class DentalSettingsPage {
  private readonly api = inject(ClinicApi);
  private readonly notices = injectNotices();
  protected readonly settings = resource({ loader: () => this.api.settings() });
  protected readonly form = inject(NonNullableFormBuilder).group({ numbering: ['fdi' as Numbering] });
  protected readonly state = new FormState(this.form);

  constructor() {
    protectUnsaved(() => this.form.dirty);
    effect(() => {
      if (this.settings.hasValue()) refill(this.form, this.settings.value().dental);
    });
  }
  protected async save(version: number): Promise<void> {
    if (!(await this.state.submit(() => this.api.saveSettings('dental', version, this.form.getRawValue())))) return;
    this.notices.saved();
    this.settings.reload();
  }
}
