import { ChangeDetectionStrategy, Component, inject, input, signal, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { Alert, Dialog, Icon } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PortalDeskApi } from '../portal-api';

/** The address of the waiting-room screen. It is shown once; a new one ends the old one. */
@Component({
  selector: 'rc-screen-link',
  imports: [Alert, Dialog, Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="rc-btn" (click)="start()"><rc-icon name="users" />{{ 'staff.screen.title' | t }}</button>
    <rc-dialog #dialog [heading]="'staff.screen.title' | t" (closed)="address.set('')">
      <div class="rc-stack">
        @if (state.summary()) {<rc-alert>{{ state.summary() }}</rc-alert>}
        @if (address(); as a) {
          <p>{{ 'staff.screen.open' | t }}</p>
          <input class="rc-input" readonly [value]="a" [attr.aria-label]="'staff.screen.address' | t" (focus)="$any($event.target).select()" />
          <div class="rc-row"><button type="button" class="rc-btn" (click)="copy(a)">{{ 'staff.screen.copy' | t }}</button><a class="rc-btn" [href]="a" target="_blank" rel="noopener">{{ 'staff.screen.here' | t }}</a></div>
        } @else {
          <p>{{ 'staff.screen.text' | t }}</p>
          <div class="rc-row"><button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" (click)="make()">{{ 'staff.screen.make' | t }}</button><button type="button" class="rc-btn rc-btn-danger" [disabled]="state.busy()" (click)="end()">{{ 'staff.screen.end' | t }}</button></div>
        }
      </div>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog.close()">{{ 'staff.close' | t }}</button>
    </rc-dialog>
  `,
})
export class ScreenLink {
  readonly branchId = input.required<string>();
  private readonly api = inject(PortalDeskApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly dialog = viewChild.required(Dialog);
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly address = signal('');

  protected start(): void {
    this.state.reset();
    this.dialog().open();
  }
  protected async make(): Promise<void> {
    const token = await this.state.submit(() => this.api.openScreen(this.branchId()));
    if (token) this.address.set(`${location.origin}/screen#${token}`);
  }
  protected async end(): Promise<void> {
    if ((await this.state.submit(() => this.api.closeScreen(this.branchId()))) === undefined) return;
    this.toasts.success(this.i18n.t('staff.screen.ended'));
    this.dialog().close();
  }
  protected async copy(address: string): Promise<void> {
    await navigator.clipboard.writeText(address);
    this.toasts.success(this.i18n.t('staff.screen.copied'));
  }
}
