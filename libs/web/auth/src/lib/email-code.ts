import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { SignInResult } from '@rivecore/contracts';
import { Alert, Field, InputDirective } from '@rivecore/ui';
import { FormState, StaffAuth, TranslatePipe } from '@rivecore/web-core';

const RESEND = 30;

/** Staff: six digits by email instead of the password. Like a forgotten password it never says whether an address is known. */
@Component({
  selector: 'rc-email-code',
  imports: [Alert, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!sentTo()) {
      <p>{{ 'auth.byCode.text' | t }}</p>
      @if (ask.summary()) {<rc-alert [requestId]="ask.requestId()">{{ ask.summary() }}</rc-alert>}
      <form class="rc-stack" [formGroup]="address" (ngSubmit)="send()" novalidate>
        <rc-field [label]="'auth.email' | t" [error]="ask.error('email')" [required]="true"><input rcInput type="email" formControlName="email" autocomplete="username" /></rc-field>
        <button class="rc-btn rc-btn-primary" [disabled]="ask.busy()" [attr.aria-busy]="ask.busy()">{{ 'auth.byCode.send' | t }}</button>
      </form>
    } @else {
      <p role="status">{{ 'auth.byCode.sent' | t: { email: sentTo() } }}</p>
      @if (check.summary() && !check.error('code')) {<rc-alert [requestId]="check.requestId()">{{ check.summary() }}</rc-alert>}
      <form class="rc-stack" [formGroup]="entry" (ngSubmit)="enter()" novalidate>
        <rc-field [label]="'auth.code.label' | t" [error]="check.error('code')" [required]="true"><input rcInput class="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" formControlName="code" /></rc-field>
        <button class="rc-btn rc-btn-primary" [disabled]="check.busy()" [attr.aria-busy]="check.busy()">{{ 'auth.signIn.submit' | t }}</button>
      </form>
      @if (ask.summary()) {<rc-alert [requestId]="ask.requestId()">{{ ask.summary() }}</rc-alert>}
      <div class="rc-row"><button type="button" class="rc-btn rc-btn-quiet" [disabled]="wait() > 0 || ask.busy()" (click)="send()">{{ wait() ? ('auth.byCode.againIn' | t: { n: wait() }) : ('auth.byCode.again' | t) }}</button>
        <button type="button" class="rc-btn rc-btn-quiet" (click)="sentTo.set('')">{{ 'auth.byCode.other' | t }}</button></div>
    }
  `,
  styles: `:host { display: grid; gap: var(--rc-space-4); } p { margin: 0; overflow-wrap: anywhere; } .rc-row { justify-content: space-around; } .code { font-size: var(--rc-text-xl); letter-spacing: 0.2em; font-variant-numeric: tabular-nums; }`,
})
export class EmailCode {
  /** What was typed on the page before. */
  readonly email = input('');
  readonly done = output<SignInResult>();
  private readonly auth = inject(StaffAuth);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly address = this.fb.group({ email: ['', [Validators.required, Validators.email]] });
  protected readonly entry = this.fb.group({ code: ['', [Validators.required, Validators.pattern(/^\s*\d{3}\s?\d{3}\s*$/)]] });
  protected readonly ask = new FormState(this.address);
  protected readonly check = new FormState(this.entry);
  protected readonly sentTo = signal('');
  private readonly allowedAt = signal(0);
  private readonly now = signal(Date.now());
  protected readonly wait = computed(() => Math.max(0, Math.ceil((this.allowedAt() - this.now()) / 1000)));

  constructor() {
    effect(() => this.address.setValue({ email: this.email() }));
    effect((onCleanup) => {
      if (!this.allowedAt()) return;
      const tick = setInterval(() => this.now.set(Date.now()), 1000);
      onCleanup(() => clearInterval(tick));
    });
  }
  protected async send(): Promise<void> {
    const email = this.address.getRawValue().email.trim();
    if ((await this.ask.submit(() => this.auth.askEmailCode(email))) === undefined) return;
    this.sentTo.set(email);
    this.now.set(Date.now());
    this.allowedAt.set(Date.now() + RESEND * 1000);
    this.entry.reset();
    this.check.reset();
  }
  protected async enter(): Promise<void> {
    const result = await this.check.submit(() => this.auth.enterEmailCode(this.sentTo(), this.entry.getRawValue().code.trim()));
    if (result) this.done.emit(result);
  }
}
