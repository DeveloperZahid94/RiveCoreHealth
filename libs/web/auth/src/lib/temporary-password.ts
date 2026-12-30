import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, output, signal, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import type { TemporaryPassword } from '@rivecore/contracts';
import { Alert, Dialog } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';

interface Who {
  fullName: string;
  email: string;
}

/** Makes a temporary password for somebody and shows it, once, with what the person needs to sign in. */
@Component({
  selector: 'rc-temporary-password',
  imports: [Alert, DatePipe, Dialog, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog #dialog [heading]="'auth.temporary.title' | t" (closed)="end()">
      @if (who(); as w) {
        <div class="rc-stack">
          @if (made(); as m) {
            <p>{{ 'auth.temporary.give' | t: { name: w.fullName } }}</p>
            <dl class="facts">
              <div><dt>{{ 'auth.temporary.address' | t }}</dt><dd>{{ address }}</dd></div>
              <div><dt>{{ 'auth.email' | t }}</dt><dd>{{ w.email }}</dd></div>
              <div><dt>{{ 'auth.temporary.title' | t }}</dt><dd class="password"><code>{{ m.password }}</code></dd></div>
            </dl>
            <rc-alert kind="warning">{{ 'auth.temporary.once' | t: { day: (m.until | date: 'd MMM y') ?? '' } }}</rc-alert>
          } @else {
            @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
            <p>{{ 'auth.temporary.ask' | t: { name: w.fullName } }}</p>
          }
        </div>
      }
      <ng-container rcDialogActions>
        <button type="button" class="rc-btn" (click)="dialog.close()">{{ (made() ? 'auth.temporary.done' : 'auth.cancel') | t }}</button>
        @if (made(); as m) {<button type="button" class="rc-btn rc-btn-primary" (click)="copy(m.password)">{{ 'auth.temporary.copy' | t }}</button>}
        @else {<button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()" (click)="make()">{{ 'auth.temporary.make' | t }}</button>}
      </ng-container>
    </rc-dialog>
  `,
  styles: `
    .facts { display: grid; gap: var(--rc-space-3); margin: 0; padding: var(--rc-space-4); border-radius: var(--rc-radius); background: var(--rc-surface-sunken); }
    dt { color: var(--rc-text-muted); font-size: var(--rc-text-sm); }
    dd { margin: 0; overflow-wrap: anywhere; }
    .password code { font-size: var(--rc-text-lg); font-weight: 600; user-select: all; }
  `,
})
export class TemporaryPasswordDialog {
  /** Closed after a password was made. */
  readonly given = output();
  protected readonly who = signal<Who | null>(null);
  protected readonly made = signal<TemporaryPassword | null>(null);
  protected readonly address = `${location.origin}/login`;
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  private give: () => Promise<TemporaryPassword> = () => Promise.reject(new Error('open() first'));
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly dialog = viewChild.required(Dialog);

  /** `give` makes a password. With `made` for a person who was just added; without, it asks first. */
  open(who: Who, give: () => Promise<TemporaryPassword>, made: TemporaryPassword | null = null): void {
    this.give = give;
    this.state.reset();
    this.who.set(who);
    this.made.set(made);
    this.dialog().open();
  }
  protected async make(): Promise<void> {
    const made = await this.state.submit(this.give);
    if (made) this.made.set(made);
  }
  protected async copy(password: string): Promise<void> {
    await navigator.clipboard.writeText(this.i18n.t('auth.temporary.message', { address: this.address, email: this.who()?.email ?? '', password }));
    this.toasts.success(this.i18n.t('auth.temporary.copied'));
  }
  protected end(): void {
    const given = !!this.made();
    this.made.set(null);
    if (given) this.given.emit();
  }
}
