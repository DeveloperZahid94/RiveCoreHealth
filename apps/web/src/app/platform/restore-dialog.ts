import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, output, signal, viewChild } from '@angular/core';
import { FormBuilder, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { RestoreFound } from '@rivecore/contracts';
import { Alert, Dialog, Field, InputDirective } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi } from './platform-api';
import { ProofFields, proofControls, proofOf } from './proof-fields';

/** Brings a clinic back from a backup: what is in the file, then the address and the password. */
@Component({
  selector: 'rc-restore-dialog',
  imports: [Alert, DatePipe, Dialog, Field, InputDirective, ProofFields, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="'platform.restore.title' | t">
      @if (found(); as f) {
        <form id="restore-form" class="rc-stack" [formGroup]="form" (ngSubmit)="restore(f)" novalidate>
          <dl class="rc-facts"><div><dt>{{ 'platform.audit.clinic' | t }}</dt><dd>{{ f.name }}</dd></div>@if (f.madeAt) {<div><dt>{{ 'platform.restore.made' | t }}</dt><dd>{{ f.madeAt | date: 'd MMM y, HH:mm' }}</dd></div>}
            <div><dt>{{ 'platform.restore.holds' | t }}</dt><dd>{{ 'platform.restore.rows' | t: { n: f.rows, files: f.files } }}</dd></div></dl>
          @if (f.status && f.status !== 'closed') {<rc-alert kind="warning">{{ 'platform.restore.closeFirst' | t }}</rc-alert>}
          @else {
            <rc-alert [kind]="f.status ? 'warning' : 'info'">{{ (f.status ? 'platform.restore.replaces' : 'platform.restore.comesBack') | t }}</rc-alert>
            <rc-field [label]="'platform.end.slug' | t: { slug: f.slug }" [error]="state.error('slug')" [required]="true"><input rcInput formControlName="slug" autocomplete="off" autocapitalize="none" spellcheck="false" /></rc-field>
            <rc-proof-fields [form]="$any(form)" [state]="state" />
          }
        </form>
      } @else if (looking.summary()) {<rc-alert [requestId]="looking.requestId()">{{ looking.summary() }}</rc-alert>}
      @else {<p role="status">{{ 'platform.restore.looking' | t }}</p>}
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'platform.cancel' | t }}</button>
      @if (free()) {<button rcDialogActions type="submit" form="restore-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'platform.restore.go' | t }}</button>}
    </rc-dialog>
  `,
  styles: `dl, p { margin: 0; }`,
})
export class RestoreDialog {
  readonly restored = output<string>();
  private readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly found = signal<RestoreFound | null>(null);
  /** Nobody works in it. */
  protected readonly free = computed(() => { const f = this.found(); return !!f && (!f.status || f.status === 'closed'); });
  protected readonly form = this.fb.group({ slug: ['', Validators.required], ...proofControls(this.fb) });
  protected readonly state = new FormState(this.form);
  protected readonly looking = new FormState(inject(FormBuilder).group({}));

  async open(look: () => Promise<RestoreFound>): Promise<void> {
    this.found.set(null);
    this.form.reset();
    this.state.reset();
    this.dialog().open();
    this.found.set((await this.looking.submit(look)) ?? null);
  }
  protected async restore(f: RestoreFound): Promise<void> {
    const { slug, ...proof } = this.form.getRawValue();
    if (!(await this.state.submit(() => this.api.restore(f.id, { slug, ...proofOf(proof) })))) return;
    this.dialog().close();
    this.toasts.success(this.i18n.t('platform.restore.done', { name: f.name }));
    this.restored.emit(f.clinicId);
  }
}
