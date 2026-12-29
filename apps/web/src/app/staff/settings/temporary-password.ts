import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, output, signal, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import type { TemporaryPassword } from '@rivecore/contracts';
import { Alert, Dialog } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';

interface Who {
  id: string;
  fullName: string;
  email: string;
}

/** Makes a temporary password for somebody and shows it, once, with what the person needs to sign in. */
@Component({
  selector: 'rc-temporary-password',
  imports: [Alert, DatePipe, Dialog, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog #dialog [heading]="'staff.temporary.title' | t" (closed)="end()">
      @if (who(); as w) {
        <div class="rc-stack">
          @if (made(); as m) {
            <p>{{ 'staff.temporary.give' | t: { name: w.fullName } }}</p>
            <dl class="facts">
              <div><dt>{{ 'staff.temporary.address' | t }}</dt><dd>{{ address }}</dd></div>
              <div><dt>{{ 'staff.field.email' | t }}</dt><dd>{{ w.email }}</dd></div>
              <div><dt>{{ 'staff.temporary.title' | t }}</dt><dd class="password"><code>{{ m.password }}</code></dd></div>
            </dl>
            <rc-alert kind="warning">{{ 'staff.temporary.once' | t: { day: (m.until | date: 'd MMM y') ?? '' } }}</rc-alert>
          } @else {
            @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
            <p>{{ 'staff.temporary.ask' | t: { name: w.fullName } }}</p>
          }
        </div>
      }
      <ng-container rcDialogActions>
        <button type="button" class="rc-btn" (click)="dialog.close()">{{ (made() ? 'staff.temporary.done' : 'staff.cancel') | t }}</button>
        @if (made(); as m) {<button type="button" class="rc-btn rc-btn-primary" (click)="copy(m.password)">{{ 'staff.temporary.copy' | t }}</button>}
        @else {<button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()" (click)="make()">{{ 'staff.temporary.make' | t }}</button>}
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
  private readonly api = inject(ClinicApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly dialog = viewChild.required(Dialog);

  /** With `made` for a person who was just added; without, it asks first. */
  open(who: Who, made: TemporaryPassword | null = null): void {
    this.state.reset();
    this.who.set(who);
    this.made.set(made);
    this.dialog().open();
  }
  protected async make(): Promise<void> {
    const id = this.who()?.id;
    const made = id && (await this.state.submit(() => this.api.temporaryPassword(id)));
    if (made) this.made.set(made);
  }
  protected async copy(password: string): Promise<void> {
    await navigator.clipboard.writeText(this.i18n.t('staff.temporary.message', { address: this.address, email: this.who()?.email ?? '', password }));
    this.toasts.success(this.i18n.t('staff.temporary.copied'));
  }
  protected end(): void {
    const given = !!this.made();
    this.made.set(null);
    if (given) this.given.emit();
  }
}
