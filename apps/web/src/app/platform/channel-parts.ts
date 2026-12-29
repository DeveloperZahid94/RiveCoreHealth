import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Channel, Channels, ChannelTest as TestResult, PatientMessage } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { MESSAGE, MESSAGES, sendError } from './channel-text';
import { PlatformApi } from './platform-api';

/** Off, working, or what the service last refused; and how many went out. */
@Component({
  selector: 'rc-channel-state',
  imports: [Alert, DatePipe, Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = state();
    <p class="rc-row">
      @if (!s.enabled) {<span class="rc-badge">{{ 'platform.send.off' | t }}</span>}
      @else if (s.error) {<span class="rc-badge rc-badge-warning"><rc-icon name="info" />{{ 'platform.send.trouble' | t }}</span>}
      @else {<span class="rc-badge rc-badge-success"><rc-icon name="check" />{{ 'platform.send.on' | t }}</span>}
      <span class="rc-muted">{{ 'platform.send.counts' | t: { sent: s.sent, failed: s.failed } }}@if (s.sentAt) {&ngsp;{{ 'platform.send.last' | t: { at: (s.sentAt | date: 'd MMM y, HH:mm') ?? '' } }}}</span>
    </p>
    @if (s.enabled && s.error) {<rc-alert>{{ sendError(s.error) | t }}@if (channel() === 'email') {&ngsp;{{ 'platform.send.fallback' | t }}}</rc-alert>}
  `,
  styles: `:host { display: grid; gap: var(--rc-space-3); } p { margin: 0; }`,
})
export class ChannelState {
  readonly channel = input.required<Channel>();
  readonly state = input.required<Pick<Channels['email'], 'enabled' | 'error' | 'sent' | 'failed' | 'sentAt'>>();
  protected readonly sendError = sendError;
}

/** "Send a test": through what is saved, and what the service answered. */
@Component({
  selector: 'rc-channel-test',
  imports: [Alert, Dialog, Field, Icon, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="rc-btn" [disabled]="disabled()" (click)="open()"><rc-icon name="mail" />{{ 'platform.send.test' | t }}</button>
    <rc-dialog [heading]="(channel() === 'email' ? 'platform.send.testEmail' : 'platform.send.testWhatsapp') | t">
      <form [id]="'test-' + channel()" class="rc-stack" [formGroup]="form" (ngSubmit)="send()" novalidate>
        @if (state.summary() && !state.error('to')) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        @if (result(); as r) {
          @if (r.sent) {<rc-alert kind="success">{{ 'platform.send.accepted' | t }}</rc-alert>}
          @else {<rc-alert>{{ sendError(r.error) | t }}@if (r.detail) {<br />{{ 'platform.send.answer' | t: { text: r.detail } }}}</rc-alert>}
        }
        @if (channel() === 'email') {
          <rc-field [label]="'platform.send.to' | t" [error]="state.error('to')" [required]="true"><input rcInput type="email" formControlName="to" autocomplete="off" /></rc-field>
        } @else {
          <rc-field [label]="'platform.send.toPhone' | t" [hint]="'platform.send.toPhoneHint' | t" [error]="state.error('to')" [required]="true"><input rcInput type="tel" formControlName="to" autocomplete="off" /></rc-field>
          <rc-field [label]="'platform.send.which' | t"><select rcInput formControlName="kind">@for (k of offered(); track k) {<option [value]="k">{{ message[k].name | t }}</option>}</select></rc-field>
        }
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'platform.close' | t }}</button>
      <button rcDialogActions type="submit" [attr.form]="'test-' + channel()" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'platform.send.now' | t }}</button>
    </rc-dialog>
  `,
})
export class ChannelTest {
  readonly clinic = input.required<string>();
  readonly channel = input.required<Channel>();
  readonly disabled = input(false);
  readonly kinds = input<PatientMessage[]>([]);
  private readonly api = inject(PlatformApi);
  protected readonly message = MESSAGE;
  protected readonly sendError = sendError;
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly form = inject(NonNullableFormBuilder).group({ to: ['', Validators.required], kind: ['booked' as PatientMessage] });
  protected readonly state = new FormState(this.form);
  protected readonly result = signal<TestResult | undefined>(undefined);
  protected offered = () => MESSAGES.filter((k) => this.kinds().includes(k));

  protected open(): void {
    this.form.reset({ to: this.channel() === 'email' ? (this.api.me()?.email ?? '') : '', kind: this.offered()[0] ?? 'booked' });
    this.state.reset();
    this.result.set(undefined);
    this.dialog().open();
  }
  protected async send(): Promise<void> {
    this.result.set(undefined);
    this.result.set(await this.state.submit(() => this.api.testChannel(this.clinic(), this.channel(), this.form.getRawValue())));
  }
}
