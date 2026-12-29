import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { type Admin, PLATFORM_ROLES, type PlatformRole } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, I18n, listPages, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PERSON_LABEL, ROLE_LABEL } from './labels';
import { PlatformApi } from './platform-api';

@Component({
  selector: 'rc-admins-page',
  imports: [Alert, DatePipe, Dialog, Field, Icon, InputDirective, LoadState, Pager, ReactiveFormsModule, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './admins.page.html',
})
export default class AdminsPage {
  protected readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly roles = PLATFORM_ROLES;
  protected readonly roleLabel = ROLE_LABEL;
  protected readonly personLabel = PERSON_LABEL;
  protected readonly admins = resource({ loader: () => this.api.admins() });
  protected readonly pages = listPages(() => (this.admins.hasValue() ? this.admins.value() : []));

  protected readonly inviteDialog = viewChild.required<Dialog>('inviteDialog');
  protected readonly inviteForm = this.fb.group({
    fullName: ['', Validators.required], email: ['', [Validators.required, Validators.email]], role: ['support' as PlatformRole],
  });
  protected readonly inviteState = new FormState(this.inviteForm);

  protected readonly editDialog = viewChild.required<Dialog>('editDialog');
  protected readonly editing = signal<Admin | null>(null);
  protected readonly editForm = this.fb.group({ role: ['support' as PlatformRole], enabled: [true] });
  protected readonly editState = new FormState(this.editForm);

  protected openInvite(): void {
    this.inviteForm.reset();
    this.inviteState.reset();
    this.inviteDialog().open();
  }
  protected async invite(): Promise<void> {
    const input = this.inviteForm.getRawValue();
    const result = await this.inviteState.submit(() => this.api.inviteAdmin(input));
    if (!result) return;
    this.inviteDialog().close();
    this.told(result.emailSent, input.email);
    this.admins.reload();
  }
  protected openEdit(a: Admin): void {
    this.editing.set(a);
    this.editForm.reset({ role: a.role, enabled: a.status !== 'disabled' });
    this.editState.reset();
    this.editDialog().open();
  }
  protected async save(): Promise<void> {
    const a = this.editing();
    if (!a) return;
    const { role, enabled } = this.editForm.getRawValue();
    await this.act(() => this.api.updateAdmin(a.id, a.version, role, enabled));
  }
  protected signOut = (a: Admin) => () => this.api.signOutAdmin(a.id);
  protected resetTwoStep = (a: Admin) => () => this.api.resetTwoStep(a.id);
  /** Saves, or one of the dialog's other actions. */
  protected async act(work: () => Promise<unknown>): Promise<void> {
    if ((await this.editState.submit(work)) === undefined) return;
    this.editDialog().close();
    this.toasts.success(this.i18n.t('platform.saved'));
    this.admins.reload();
  }
  protected async inviteAgain(a: Admin): Promise<void> {
    const result = await this.editState.submit(() => this.api.reinviteAdmin(a.id));
    if (!result) return;
    this.editDialog().close();
    this.told(result.emailSent, a.email);
  }
  private told(sent: boolean, email: string): void {
    if (sent) this.toasts.success(this.i18n.t('platform.invited', { email }));
    else this.toasts.error(this.i18n.t('platform.emailFailed'));
  }
}
