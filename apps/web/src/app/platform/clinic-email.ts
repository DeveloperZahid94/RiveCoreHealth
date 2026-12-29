import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { type Channels, EMAIL_PROVIDERS, type EmailProvider } from '@rivecore/contracts';
import { Alert, Field, InputDirective } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { ChannelState, ChannelTest } from './channel-parts';
import { EMAIL_SERVICE } from './channel-text';
import { PlatformApi } from './platform-api';

/** Which email service a clinic sends with. */
@Component({
  selector: 'rc-clinic-email',
  imports: [Alert, ChannelState, ChannelTest, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-card', role: 'region', 'aria-labelledby': 'c-mail' },
  template: `
    <form class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
      <h2 id="c-mail">{{ 'platform.mail.title' | t }}</h2>
      <rc-channel-state channel="email" [state]="now()" />
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      <label class="rc-check"><input type="checkbox" formControlName="enabled" />{{ 'platform.mail.enabled' | t }}</label>
      <label class="rc-check"><input type="checkbox" formControlName="signInCodes" />{{ 'platform.mail.signInCodes' | t }}</label>
      <div class="rc-fields"><rc-field [label]="'platform.send.service' | t" [hint]="service[provider()].help | t"><select rcInput formControlName="provider">@for (p of providers; track p) {<option [value]="p">{{ service[p].name | t }}</option>}</select></rc-field></div>
      <div class="rc-fields">
        <rc-field [label]="'platform.mail.fromName' | t" [hint]="'platform.mail.fromNameHint' | t" [error]="state.error('fromName')"><input rcInput formControlName="fromName" maxlength="80" autocomplete="off" /></rc-field>
        @if (provider() !== 'platform') {<rc-field [label]="'platform.mail.fromEmail' | t" [hint]="'platform.mail.fromEmailHint' | t" [error]="state.error('fromEmail')" [required]="true"><input rcInput type="email" formControlName="fromEmail" autocomplete="off" /></rc-field>}
        <rc-field [label]="'platform.mail.replyTo' | t" [hint]="'platform.mail.replyToHint' | t" [error]="state.error('replyTo')"><input rcInput type="email" formControlName="replyTo" autocomplete="off" /></rc-field>
        @if (provider() === 'mailgun') {<rc-field [label]="'platform.mail.domain' | t" [error]="state.error('domain')" [required]="true"><input rcInput formControlName="domain" placeholder="mail.example.com" autocomplete="off" /></rc-field>}
        @if (provider() === 'mailgun' || provider() === 'sendgrid') {<rc-field [label]="'platform.mail.region' | t"><select rcInput formControlName="region"><option value="us">{{ 'platform.mail.world' | t }}</option><option value="eu">{{ 'platform.mail.europe' | t }}</option></select></rc-field>}
        @if (provider() === 'smtp') {
          <rc-field [label]="'platform.mail.host' | t" [error]="state.error('host')" [required]="true"><input rcInput formControlName="host" placeholder="smtp.example.com" autocomplete="off" /></rc-field>
          <rc-field [label]="'platform.mail.port' | t" [hint]="'platform.mail.portHint' | t" [error]="state.error('port')" [required]="true"><input rcInput type="number" min="1" max="65535" formControlName="port" /></rc-field>
          <rc-field [label]="'platform.mail.user' | t" [error]="state.error('user')"><input rcInput formControlName="user" autocomplete="off" /></rc-field>
        }
        @if (provider() !== 'platform') {<rc-field [label]="service[provider()].secret | t" [hint]="now().saved && provider() === now().provider ? (now().hint ? ('platform.send.saved' | t: { end: now().hint ?? '' }) : ('platform.send.savedShort' | t)) : ('platform.send.secretHint' | t)" [error]="state.error('secret')"><input rcInput type="password" formControlName="secret" autocomplete="new-password" /></rc-field>}
      </div>
      @if (api.isSuperAdmin()) {
        <div class="rc-row"><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'platform.mail.save' | t }}</button>
          <rc-channel-test [clinic]="clinic()" channel="email" [disabled]="form.dirty" />@if (form.dirty) {<span class="rc-muted">{{ 'platform.send.saveFirst' | t }}</span>}</div>
      }
    </form>
  `,
  styles: `:host { display: block; }`,
})
export class ClinicEmail {
  readonly clinic = input.required<string>();
  readonly now = input.required<Channels['email']>();
  readonly saved = output();
  protected readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly providers = EMAIL_PROVIDERS;
  protected readonly service = EMAIL_SERVICE;
  protected readonly provider = signal<EmailProvider>('platform');
  protected readonly form = inject(NonNullableFormBuilder).group({
    enabled: [true], signInCodes: [true], provider: ['platform' as EmailProvider], fromName: [''], fromEmail: [''], replyTo: [''], region: ['us' as 'us' | 'eu'], domain: [''], host: [''], port: [587 as number | null], user: [''], secret: [''],
  });
  protected readonly state = new FormState(this.form);

  constructor() {
    this.form.controls.provider.valueChanges.subscribe((p) => this.provider.set(p));
    effect(() => {
      const { enabled, signInCodes, provider, config: c } = this.now();
      if (!this.form.dirty) this.form.reset({ enabled, signInCodes, provider, fromName: c.fromName ?? '', fromEmail: c.fromEmail ?? '', replyTo: c.replyTo ?? '', region: c.region ?? 'us', domain: c.domain ?? '', host: c.host ?? '', port: c.port ?? 587, user: c.user ?? '', secret: '' });
      if (!this.api.isSuperAdmin()) this.form.disable();
    });
  }
  protected async save(): Promise<void> {
    const { secret, ...v } = this.form.getRawValue();
    if ((await this.state.submit(() => this.api.saveChannel(this.clinic(), 'email', { ...v, version: this.now().version, secret: secret.trim() || null }))) === undefined) return;
    this.toasts.success(this.i18n.t('platform.saved'));
    this.saved.emit();
  }
}
