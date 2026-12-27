import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { Alert, Field, InputDirective } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { ClinicalApi } from '../clinical-api';
import { injectSaved } from '../forms';
import { PatientApi, PICTURE_TYPES } from '../patient-api';
import { PrivateImage } from '../private-image';

/** The signature that appears on this person's prescriptions and letters. */
@Component({
  selector: 'rc-signature-page',
  imports: [Alert, Field, InputDirective, PrivateImage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'staff.signature.title' | t }}</h1>
    <section class="rc-card rc-stack">
      <p>{{ 'staff.signature.text' | t }}</p>
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      <rc-private-image path="signature" [version]="version()" [alt]="'staff.signature.title' | t" empty="user" />
      <rc-field [label]="'staff.signature.choose' | t" [hint]="'staff.signature.hint' | t"><input #file rcInput type="file" [accept]="types" [disabled]="state.busy()" (change)="set(file)" /></rc-field>
      <div><button type="button" class="rc-btn" [disabled]="state.busy()" (click)="set(null)">{{ 'staff.signature.remove' | t }}</button></div>
    </section>
  `,
  styles: `:host { display: block; max-inline-size: 40rem; } rc-private-image { inline-size: 16rem; block-size: 6rem; }`,
})
export default class SignaturePage {
  private readonly api = inject(ClinicalApi);
  private readonly files = inject(PatientApi);
  private readonly notices = injectSaved();
  protected readonly types = PICTURE_TYPES;
  protected readonly version = signal(0);
  protected readonly state = new FormState(inject(FormBuilder).group({}));

  protected async set(input: HTMLInputElement | null): Promise<void> {
    const file = input?.files?.[0];
    if (input && !file) return;
    const done = await this.state.submit(async () => { await this.api.setSignature(file ? await this.files.upload(file) : null); return true; });
    if (input) input.value = '';
    if (!done) return;
    this.notices.saved();
    this.version.update((n) => n + 1);
  }
}
