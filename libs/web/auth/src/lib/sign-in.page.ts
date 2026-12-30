import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, signal, type Type } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { CodeStep, SignInResult } from '@rivecore/contracts';
import { Alert, Field, InputDirective, Reveal } from '@rivecore/ui';
import { FormState, injectPasswordAuth, TranslatePipe } from '@rivecore/web-core';
import { AuthFrame } from './auth-frame';
import { EmailCode } from './email-code';
import { KnownClinic } from './known-clinic';
import { NewPassword } from './new-password';
import { SecondStep } from './second-step';

/** The build sets it to false for production and then drops the code behind it. */
declare const ngDevMode: unknown;

@Component({
  selector: 'rc-sign-in-page',
  imports: [Alert, AuthFrame, EmailCode, Field, InputDirective, NewPassword, NgComponentOutlet, ReactiveFormsModule, Reveal, RouterLink, SecondStep, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (own(); as o) {
      <rc-auth-frame [heading]="'auth.own.title' | t">
        <p>{{ 'auth.own.text' | t: { name: o.fullName } }}</p>
        <rc-new-password [token]="o.challenge" [email]="o.email" (done)="go($event)" />
        <button type="button" class="rc-btn rc-btn-quiet" (click)="own.set(undefined)">{{ 'auth.startAgain' | t }}</button>
      </rc-auth-frame>
    } @else if (next(); as step) {
      <rc-auth-frame [heading]="(step.step === 'setup' ? 'auth.setup.title' : 'auth.code.title') | t">
        <rc-second-step [step]="step" (done)="enter()" />
        <button type="button" class="rc-btn rc-btn-quiet" (click)="next.set(undefined)">{{ 'auth.startAgain' | t }}</button>
      </rc-auth-frame>
    } @else if (byCode()) {
      <rc-auth-frame [heading]="'auth.byCode.title' | t">
        <rc-email-code [email]="typed()" (done)="go($event)" />
        <button type="button" class="rc-btn rc-btn-quiet" (click)="byCode.set(false)">{{ 'auth.byCode.password' | t }}</button>
      </rc-auth-frame>
    } @else {
      <rc-auth-frame [heading]="'auth.signIn.title' | t">
        @if (ended() && !state.summary()) {<rc-alert [kind]="ended() === 'replaced' ? 'warning' : 'info'">{{ (ended() === 'replaced' ? 'auth.signIn.replaced' : ended() === 'idle' ? 'auth.signIn.idle' : 'auth.signIn.ended') | t }}</rc-alert>}
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <form class="rc-stack" [formGroup]="form" (ngSubmit)="send()" novalidate>
          <rc-field [label]="'auth.email' | t" [error]="state.error('email')" [required]="true">
            <input rcInput type="email" formControlName="email" autocomplete="username" />
          </rc-field>
          <rc-field [label]="'auth.password' | t" [error]="state.error('password')" [required]="true">
            <rc-reveal [show]="'auth.showPassword' | t" [hide]="'auth.hidePassword' | t"><input rcInput type="password" formControlName="password" autocomplete="current-password" /></rc-reveal>
          </rc-field>
          <button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'auth.signIn.submit' | t }}</button>
        </form>
        @if (auth.realm === 'staff') {<button type="button" class="rc-btn" (click)="withCode()">{{ 'auth.signIn.byCode' | t }}</button>}
        <div class="rc-row links">
          <a class="rc-btn rc-btn-quiet" [routerLink]="auth.base + '/forgot-password'">{{ 'auth.signIn.forgot' | t }}</a>
          @if (auth.realm === 'staff' && known.clinic()) {<button type="button" class="rc-btn rc-btn-quiet" (click)="known.forget()">{{ 'auth.signIn.otherClinic' | t }}</button>}
        </div>
        @if (demo(); as accounts) {<ng-container *ngComponentOutlet="accounts; inputs: demoInputs" />}
      </rc-auth-frame>
    }
  `,
  styles: `.links { justify-content: space-around; gap: 0 var(--rc-space-2); }`,
})
export default class SignInPage {
  readonly returnUrl = input<string>();
  readonly ended = input<string>();
  protected readonly auth = injectPasswordAuth();
  protected readonly known = inject(KnownClinic);
  protected readonly next = signal<CodeStep | undefined>(undefined);
  /** Came in with a temporary password: the own one has to be chosen first. */
  protected readonly own = signal<Extract<SignInResult, { step: 'new_password' }> | undefined>(undefined);
  protected readonly form = inject(NonNullableFormBuilder).group({ email: ['', [Validators.required, Validators.email]], password: ['', Validators.required] });
  protected readonly state = new FormState(this.form);
  /** Staff can have a code emailed instead of typing the password. */
  protected readonly byCode = signal(false);
  protected readonly typed = signal('');
  private readonly router = inject(Router);
  protected readonly demo = signal<Type<unknown> | undefined>(undefined);
  protected readonly demoInputs = { realm: this.auth.realm, pick: (email: string, password: string) => this.form.setValue({ email, password }) };

  constructor() {
    if (typeof ngDevMode !== 'undefined' && ngDevMode) void import('../dev/demo-accounts').then((m) => this.demo.set(m.DemoAccounts));
  }

  protected async send(): Promise<void> {
    const { email, password } = this.form.getRawValue();
    const result = await this.state.submit(() => this.auth.signIn(email, password));
    if (!result) return;
    this.form.controls.password.reset();
    this.go(result);
  }
  protected withCode(): void {
    this.typed.set(this.form.getRawValue().email.trim());
    this.form.controls.password.reset();
    this.state.reset();
    this.byCode.set(true);
  }
  protected go(result: SignInResult): void {
    this.own.set(result.step === 'new_password' ? result : undefined);
    if (result.step === 'signed_in') this.enter();
    else if (result.step !== 'new_password') this.next.set(result);
  }
  protected enter(): void {
    const to = this.returnUrl();
    // Only an address of this app.
    void this.router.navigateByUrl(to && /^\/(?![/\\])/.test(to) ? to : this.auth.base || '/');
  }
}
