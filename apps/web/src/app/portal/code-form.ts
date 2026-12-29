import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Alert, Field, InputDirective } from '@rivecore/ui';
import { FormState, PatientAuth, TranslatePipe } from '@rivecore/web-core';

const RESEND = 30;

/** Email, then the six digits from it (docs 5.5). It never says whether an address is known. */
@Component({
  selector: 'rc-code-form',
  imports: [Alert, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!sentTo()) {
      <form class="rc-stack" [formGroup]="address" (ngSubmit)="send()" novalidate>
        @if (ask.summary()) {<rc-alert [requestId]="ask.requestId()">{{ ask.summary() }}</rc-alert>}
        @if (email()) {<p>{{ 'portal.code.sendTo' | t: { email: email() } }}</p>} @else {
          <rc-field [label]="'portal.code.email' | t" [hint]="'portal.code.emailHint' | t" [error]="ask.error('email')" [required]="true"><input rcInput type="email" autocomplete="email" inputmode="email" formControlName="email" /></rc-field>
        }
        <div><button class="rc-btn rc-btn-primary" [disabled]="ask.busy()" [attr.aria-busy]="ask.busy()">{{ 'portal.code.send' | t }}</button></div>
      </form>
    } @else {
      <form class="rc-stack" [formGroup]="entry" (ngSubmit)="enter()" novalidate>
        <p role="status">{{ 'portal.code.sent' | t: { email: sentTo() } }}</p>
        @if (check.summary()) {<rc-alert [requestId]="check.requestId()">{{ check.summary() }}</rc-alert>}
        <rc-field [label]="'portal.code.code' | t" [error]="check.error('code')" [required]="true"><input rcInput class="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" formControlName="code" /></rc-field>
        <div class="rc-row">
          <button class="rc-btn rc-btn-primary" [disabled]="check.busy()" [attr.aria-busy]="check.busy()">{{ 'portal.code.enter' | t }}</button>
          <button type="button" class="rc-btn rc-btn-quiet" [disabled]="wait() > 0 || ask.busy()" (click)="send()">{{ wait() ? ('portal.code.againIn' | t: { n: wait() }) : ('portal.code.again' | t) }}</button>
          @if (!email()) {<button type="button" class="rc-btn rc-btn-quiet" (click)="other()">{{ 'portal.code.other' | t }}</button>}
        </div>
        @if (ask.summary()) {<rc-alert>{{ ask.summary() }}</rc-alert>}
      </form>
    }
  `,
  // A page that wants the button and the code as wide as itself sets --code-width.
  styles: `.rc-btn-primary { inline-size: var(--code-width, auto); } .code { max-inline-size: var(--code-width, 12rem); font-size: var(--rc-text-xl); letter-spacing: 0.2em; font-variant-numeric: tabular-nums; }`,
})
export class CodeForm {
  /** Signed in already: only this address can open the records again. */
  readonly email = input('');
  readonly done = output<void>();
  private readonly auth = inject(PatientAuth);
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
    effect(() => {
      if (this.email()) this.address.setValue({ email: this.email() });
    });
    effect((onCleanup) => {
      if (!this.allowedAt()) return;
      const tick = setInterval(() => this.now.set(Date.now()), 1000);
      onCleanup(() => clearInterval(tick));
    });
  }
  protected async send(): Promise<void> {
    const { email } = this.address.getRawValue();
    if ((await this.ask.submit(() => this.auth.askCode(email.trim()))) === undefined) return;
    this.sentTo.set(email.trim());
    this.now.set(Date.now());
    this.allowedAt.set(Date.now() + RESEND * 1000);
    this.entry.reset();
  }
  protected async enter(): Promise<void> {
    const code = this.entry.getRawValue().code.replace(/\s/g, '');
    const ok = await this.check.submit(() => this.auth.enterCode(this.sentTo(), code).then(() => true));
    if (ok) this.done.emit();
  }
  protected other(): void {
    this.sentTo.set('');
    this.check.reset();
  }
}
