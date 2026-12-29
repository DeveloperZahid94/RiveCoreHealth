import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { type Channels, type PatientMessage, WHATSAPP_PROVIDERS, type WhatsappProvider } from '@rivecore/contracts';
import { Alert, Field, InputDirective } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { ChannelState, ChannelTest } from './channel-parts';
import { MESSAGE, MESSAGES, WHATSAPP_SERVICE } from './channel-text';
import { PlatformApi } from './platform-api';

/** WhatsApp of a clinic: the account, and the approved template of each message. */
@Component({
  selector: 'rc-clinic-whatsapp',
  imports: [Alert, ChannelState, ChannelTest, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-card', role: 'region', 'aria-labelledby': 'c-wa' },
  template: `
    <form class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
      <h2 id="c-wa">{{ 'platform.wa.title' | t }}</h2>
      <rc-channel-state channel="whatsapp" [state]="now()" />
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.error('templates') || state.summary() }}</rc-alert>}
      <label class="rc-check"><input type="checkbox" formControlName="enabled" />{{ 'platform.wa.enabled' | t }}</label>
      <p class="rc-muted">{{ 'platform.wa.consent' | t }}</p>
      <div class="rc-fields"><rc-field [label]="'platform.send.service' | t" [hint]="service[provider()].help | t"><select rcInput formControlName="provider">@for (p of providers; track p) {<option [value]="p">{{ service[p].name | t }}</option>}</select></rc-field></div>
      <div class="rc-fields">
        @if (provider() === 'meta') {
          <rc-field [label]="'platform.wa.phoneId' | t" [hint]="'platform.wa.phoneIdHint' | t" [error]="state.error('sender')" [required]="true"><input rcInput inputmode="numeric" formControlName="sender" autocomplete="off" /></rc-field>
        } @else {
          <rc-field [label]="'platform.wa.account' | t" [error]="state.error('account')" [required]="true"><input rcInput formControlName="account" placeholder="AC…" autocomplete="off" /></rc-field>
          <rc-field [label]="'platform.wa.apiKey' | t" [hint]="'platform.wa.apiKeyHint' | t" [error]="state.error('user')"><input rcInput formControlName="user" placeholder="SK…" autocomplete="off" /></rc-field>
          <rc-field [label]="'platform.wa.from' | t" [hint]="'platform.wa.fromHint' | t" [error]="state.error('sender')" [required]="true"><input rcInput formControlName="sender" autocomplete="off" /></rc-field>
        }
        <rc-field [label]="(provider() === 'meta' ? 'platform.wa.token' : 'platform.wa.secret') | t" [hint]="now().saved && provider() === now().provider ? (now().hint ? ('platform.send.saved' | t: { end: now().hint ?? '' }) : ('platform.send.savedShort' | t)) : ('platform.send.secretHint' | t)" [error]="state.error('secret')"><input rcInput type="password" formControlName="secret" autocomplete="new-password" /></rc-field>
        <rc-field [label]="'platform.wa.country' | t" [hint]="'platform.wa.countryHint' | t" [error]="state.error('country')" [required]="true"><input rcInput inputmode="numeric" maxlength="4" formControlName="country" placeholder="91" autocomplete="off" /></rc-field>
      </div>
      <h3>{{ 'platform.wa.templates' | t }}</h3>
      <p class="rc-muted">{{ 'platform.wa.templatesText' | t }}</p>
      @if (provider() === 'meta') {<div class="rc-fields"><rc-field [label]="'platform.wa.language' | t" [hint]="'platform.wa.languageHint' | t"><input rcInput maxlength="10" formControlName="language" autocomplete="off" /></rc-field></div>}
      <div class="templates" formGroupName="templates">
        @for (k of messages; track k) {
          <rc-field [label]="message[k].name | t" [hint]="message[k].sample | t" [error]="state.error(k)"><input rcInput [formControlName]="k" [placeholder]="provider() === 'meta' ? 'visit_' + k : 'HX…'" autocomplete="off" autocapitalize="none" spellcheck="false" /></rc-field>
        }
      </div>
      @if (api.isSuperAdmin()) {
        <div class="rc-row"><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'platform.wa.save' | t }}</button>
          <rc-channel-test [clinic]="clinic()" channel="whatsapp" [kinds]="ready()" [disabled]="form.dirty || !ready().length" />@if (form.dirty) {<span class="rc-muted">{{ 'platform.send.saveFirst' | t }}</span>}</div>
      }
    </form>
  `,
  styles: `:host { display: block; } h3, p { margin: 0; } .templates { display: grid; gap: var(--rc-space-4) var(--rc-space-6); grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); align-items: start; }`,
})
export class ClinicWhatsapp {
  readonly clinic = input.required<string>();
  readonly now = input.required<Channels['whatsapp']>();
  readonly saved = output();
  protected readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly providers = WHATSAPP_PROVIDERS;
  protected readonly service = WHATSAPP_SERVICE;
  protected readonly messages = MESSAGES;
  protected readonly message = MESSAGE;
  protected readonly provider = signal<WhatsappProvider>('meta');
  /** What has a saved template. */
  protected readonly ready = computed(() => Object.keys(this.now().config.templates ?? {}) as PatientMessage[]);
  protected readonly form = this.fb.group({
    enabled: [false], provider: ['meta' as WhatsappProvider], sender: ['', Validators.required], account: [''], user: [''], secret: [''], country: ['', [Validators.required, Validators.pattern(/^[1-9]\d{0,3}$/)]], language: ['en'],
    templates: this.fb.group(Object.fromEntries(MESSAGES.map((k) => [k, ''])) as Record<PatientMessage, string>),
  });
  protected readonly state = new FormState(this.form);

  constructor() {
    this.form.controls.provider.valueChanges.subscribe((p) => this.provider.set(p));
    effect(() => {
      const { enabled, provider, config: c } = this.now(), t = c.templates ?? {};
      if (!this.form.dirty) this.form.reset({
        enabled, provider, sender: c.sender ?? '', account: c.account ?? '', user: c.user ?? '', secret: '', country: c.country ?? '', language: Object.values(t).find((x) => x?.language)?.language ?? 'en',
        templates: Object.fromEntries(MESSAGES.map((k) => [k, t[k]?.name ?? ''])) as Record<PatientMessage, string>,
      });
      if (!this.api.isSuperAdmin()) this.form.disable();
    });
  }
  protected async save(): Promise<void> {
    const { secret, language, templates, ...v } = this.form.getRawValue(), meta = v.provider === 'meta';
    const input = {
      ...v, version: this.now().version, secret: secret.trim() || null,
      templates: Object.fromEntries(MESSAGES.flatMap((k) => (templates[k].trim() ? [[k, { name: templates[k].trim(), language: meta ? language.trim() : '' }]] : []))),
    };
    if ((await this.state.submit(() => this.api.saveChannel(this.clinic(), 'whatsapp', input))) === undefined) return;
    this.toasts.success(this.i18n.t('platform.saved'));
    this.saved.emit();
  }
}
