import { ChangeDetectionStrategy, Component, inject, input, output, resource } from '@angular/core';
import type { ClinicDetail } from '@rivecore/contracts';
import { Alert, LoadState, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { MESSAGE, MESSAGES } from './channel-text';
import { ClinicEmail } from './clinic-email';
import { ClinicWhatsapp } from './clinic-whatsapp';
import { PlatformApi } from './platform-api';

/** What patients of a clinic hear, when, and with which services (docs 2.12). */
@Component({
  selector: 'rc-clinic-messages',
  imports: [Alert, ClinicEmail, ClinicWhatsapp, LoadState, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (clinic().isDemo) {<rc-alert kind="info">{{ 'platform.msg.demo' | t }}</rc-alert>}
    <rc-load-state [of]="channels" />
    @if (channels.hasValue()) {
      <rc-clinic-email [clinic]="clinic().id" [now]="channels.value().email" (saved)="again()" />
      <rc-clinic-whatsapp [clinic]="clinic().id" [now]="channels.value().whatsapp" (saved)="again()" />
    }
    <section class="rc-card rc-stack" aria-labelledby="c-when">
      <h2 id="c-when">{{ 'platform.msg.title' | t }}</h2>
      <p class="rc-muted">{{ 'platform.msg.text' | t }}</p>
      <div class="rc-table-wrap" tabindex="0" role="region" aria-labelledby="c-when"><table class="rc-table"><thead><tr><th scope="col">{{ 'platform.msg.message' | t }}</th><th scope="col">{{ 'platform.msg.when' | t }}</th></tr></thead>
        <tbody>@for (k of messages; track k) {<tr><th scope="row">{{ message[k].name | t }}</th><td>{{ message[k].when | t }}</td></tr>}</tbody></table></div>
    </section>
  `,
  styles: `:host { display: grid; gap: var(--rc-space-4); } h2, p { margin: 0; }`,
})
export class ClinicMessages {
  readonly clinic = input.required<ClinicDetail>();
  /** For the history on the page. */
  readonly saved = output();
  private readonly api = inject(PlatformApi);
  protected readonly messages = MESSAGES;
  protected readonly message = MESSAGE;
  protected readonly channels = resource({ params: () => this.clinic().id, loader: ({ params }) => this.api.channels(params) });
  protected again(): void {
    this.channels.reload();
    this.saved.emit();
  }
}
