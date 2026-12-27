import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, resource, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { API_BASE, type Device, PASSWORD_MIN, type TwoStepSetup, type TwoStepState } from '@rivecore/contracts';
import { Alert, Field, InputDirective, LoadState } from '@rivecore/ui';
import { AREA_AUTH, FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';
import { deviceName } from './device-name';
import { RecoveryCodes } from './recovery-codes';
import { TotpSetup } from './totp-setup';

/** Own password, two-step sign-in and devices. The same page in the staff and platform areas. */
@Component({
  selector: 'rc-account-page',
  imports: [Alert, DatePipe, Field, InputDirective, LoadState, ReactiveFormsModule, RecoveryCodes, TotpSetup, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './account.page.html',
  styles: `:host { display: grid; gap: var(--rc-space-6); max-inline-size: 48rem; } form { max-inline-size: 26rem; } .rc-page-title { margin: 0; }`,
})
export default class AccountPage {
  protected readonly auth = inject(AREA_AUTH);
  protected readonly min = PASSWORD_MIN;
  private readonly http = inject(HttpClient);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly url = `${API_BASE}/${this.auth.realm}/account`;
  private post = <T>(path: string, body: unknown) => firstValueFrom(this.http.post<T>(`${this.url}/${path}`, body));

  protected readonly passwordForm = this.fb.group({ currentPassword: ['', Validators.required], newPassword: ['', [Validators.required, Validators.minLength(PASSWORD_MIN)]] });
  protected readonly passwordState = new FormState(this.passwordForm);
  /** The contract calls a refused new password `password`, wherever it is chosen. */
  protected newPasswordError = () => this.passwordState.error('newPassword') || this.passwordState.error('password');

  protected readonly twoStep = resource({ loader: () => firstValueFrom(this.http.get<TwoStepState>(`${this.url}/two-step`)) });
  protected readonly setup = signal<TwoStepSetup | undefined>(undefined);
  protected readonly recoveryCodes = signal<string[] | undefined>(undefined);
  protected readonly confirmForm = this.fb.group({ password: ['', Validators.required], code: [''] });
  protected readonly confirmState = new FormState(this.confirmForm);
  protected readonly codeForm = this.fb.group({ code: ['', Validators.required] });
  protected readonly codeState = new FormState(this.codeForm);

  protected readonly devices = resource({ loader: () => firstValueFrom(this.http.get<Device[]>(`${this.url}/sessions`)) });
  protected deviceName = (d: Device) => deviceName(d.device) || this.i18n.t('auth.devices.unknown');

  protected async changePassword(): Promise<void> {
    if ((await this.passwordState.submit(() => this.post('password', this.passwordForm.getRawValue()))) === undefined) return;
    this.passwordForm.reset();
    this.toasts.success(this.i18n.t('auth.change.done'));
    this.devices.reload();
  }

  protected async startOrStop(on: boolean): Promise<void> {
    const setup = await this.confirmState.submit(() => this.post<TwoStepSetup | null>(on ? 'two-step/stop' : 'two-step/start', { password: this.confirmForm.getRawValue().password, ...(on ? { code: this.confirmForm.getRawValue().code } : {}) }));
    if (setup === undefined) return;
    this.confirmForm.reset();
    if (setup) this.setup.set(setup);
    else this.twoStep.reload();
  }
  protected async confirm(): Promise<void> {
    const result = await this.codeState.submit(() => this.post<{ recoveryCodes: string[] }>('two-step/confirm', this.codeForm.getRawValue()));
    if (!result) return;
    this.codeForm.reset();
    this.setup.set(undefined);
    this.recoveryCodes.set(result.recoveryCodes);
  }
  protected codesSaved(): void {
    this.recoveryCodes.set(undefined);
    this.twoStep.reload();
  }

  protected async endSession(d: Device): Promise<void> {
    try {
      await firstValueFrom(this.http.delete(`${this.url}/sessions/${d.id}`));
      this.toasts.success(this.i18n.t('auth.devices.ended'));
    } catch (e) {
      this.toasts.error((e as Error).message);
    }
    this.devices.reload();
  }
}
