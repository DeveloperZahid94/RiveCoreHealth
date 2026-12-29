import { ChangeDetectionStrategy, Component, inject, output, signal, viewChild } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import type { PortalAppointment } from '@rivecore/contracts';
import { Alert, Dialog, Field, InputDirective } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PortalApi } from './portal-api';
import { DayPipe } from './portal-text';

/** "Cancel this visit?" */
@Component({
  selector: 'rc-cancel-visit',
  imports: [Alert, DayPipe, Dialog, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog #dialog [heading]="'portal.cancel.title' | t">
      @if (leaving(); as v) {
        <form id="cancel-visit" class="rc-stack" [formGroup]="form" (ngSubmit)="cancel(v)" novalidate>
          @if (state.summary()) {<rc-alert>{{ state.summary() }}</rc-alert>}
          <p>{{ v.service }}, {{ v.patient }}<br /><strong>{{ v.day | day }}, {{ v.from }}</strong></p>
          <rc-field [label]="'portal.cancel.reason' | t"><input rcInput type="text" maxlength="200" formControlName="reason" /></rc-field>
        </form>
      }
      <ng-container rcDialogActions><button type="button" class="rc-btn" (click)="dialog.close()">{{ 'portal.cancel.keep' | t }}</button>
        <button form="cancel-visit" class="rc-btn rc-btn-danger" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'portal.cancel.confirm' | t }}</button></ng-container>
    </rc-dialog>
  `,
})
export class CancelVisit {
  readonly done = output();
  private readonly api = inject(PortalApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly dialog = viewChild.required<Dialog>('dialog');
  protected readonly leaving = signal<PortalAppointment | null>(null);
  protected readonly form = new FormGroup({ reason: new FormControl('', { nonNullable: true }) });
  protected readonly state = new FormState(this.form);
  ask(v: PortalAppointment): void {
    this.form.reset();
    this.state.reset();
    this.leaving.set(v);
    this.dialog().open();
  }
  protected async cancel(v: PortalAppointment): Promise<void> {
    if (!(await this.state.submit(() => this.api.cancel(v.id, this.form.getRawValue().reason)))) return;
    this.dialog().close();
    this.toasts.success(this.i18n.t('portal.cancel.done'));
    this.done.emit();
  }
}
