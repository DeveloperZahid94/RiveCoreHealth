import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, signal, type Type } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { SignInResult } from '@rivecore/contracts';
import { Alert, Field, InputDirective } from '@rivecore/ui';
import { FormState, injectPasswordAuth, TranslatePipe } from '@rivecore/web-core';
import { AuthFrame } from './auth-frame';
import { SecondStep } from './second-step';

/** The build sets it to false for production and then drops the code behind it. */
declare const ngDevMode: unknown;

@Component({
  selector: 'rc-sign-in-page',
  imports: [Alert, AuthFrame, Field, InputDirective, NgComponentOutlet, ReactiveFormsModule, RouterLink, SecondStep, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (next(); as step) {
      <rc-auth-frame [heading]="(step.step === 'setup' ? 'auth.setup.title' : 'auth.code.title') | t">
        <rc-second-step [step]="step" (done)="enter()" />
        <button type="button" class="rc-btn rc-btn-quiet" (click)="next.set(undefined)">{{ 'auth.startAgain' | t }}</button>
      </rc-auth-frame>
    } @else {
      <rc-auth-frame [heading]="'auth.signIn.title' | t">
        @if (ended() && !state.summary()) {<rc-alert kind="info">{{ 'auth.signIn.ended' | t }}</rc-alert>}
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <form class="rc-stack" [formGroup]="form" (ngSubmit)="send()" novalidate>
          <rc-field [label]="'auth.email' | t" [error]="state.error('email')" [required]="true">
            <input rcInput type="email" formControlName="email" autocomplete="username" />
          </rc-field>
          <rc-field [label]="'auth.password' | t" [error]="state.error('password')" [required]="true">
            <input rcInput type="password" formControlName="password" autocomplete="current-password" />
          </rc-field>
          <button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'auth.signIn.submit' | t }}</button>
        </form>
        <a class="rc-btn rc-btn-quiet" [routerLink]="auth.base + '/forgot-password'">{{ 'auth.signIn.forgot' | t }}</a>
        @if (demo(); as accounts) {<ng-container *ngComponentOutlet="accounts; inputs: demoInputs" />}
      </rc-auth-frame>
    }
  `,
})
export default class SignInPage {
  readonly returnUrl = input<string>();
  readonly ended = input<string>();
  protected readonly auth = injectPasswordAuth();
  protected readonly next = signal<Exclude<SignInResult, { step: 'signed_in' }> | undefined>(undefined);
  protected readonly form = inject(NonNullableFormBuilder).group({ email: ['', [Validators.required, Validators.email]], password: ['', Validators.required] });
  protected readonly state = new FormState(this.form);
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
    if (result.step === 'signed_in') this.enter();
    else this.next.set(result);
  }
  protected enter(): void {
    const to = this.returnUrl();
    // Only an address of this app.
    void this.router.navigateByUrl(to && /^\/(?![/\\])/.test(to) ? to : this.auth.base || '/');
  }
}
