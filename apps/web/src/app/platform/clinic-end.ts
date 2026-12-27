import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, resource, signal, viewChild } from '@angular/core';
import { FormBuilder, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import type { Backup, ClinicDetail } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi } from './platform-api';
import { sha256 } from './sha256';

const STATUS: Record<NonNullable<Backup>['status'], string> = { queued: 'platform.end.queued', working: 'platform.end.working', ready: 'platform.end.ready', failed: 'platform.end.failed', gone: 'platform.end.gone' };

/** The end of a clinic (docs 10.3): a backup that somebody has downloaded and checked, then everything is deleted. */
@Component({
  selector: 'rc-clinic-end',
  imports: [Alert, DatePipe, Dialog, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="rc-card rc-stack" aria-labelledby="c-end">
      <h2 id="c-end">{{ 'platform.end.title' | t }}</h2>
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      @if (clinic().isDemo) {
        <p>{{ 'platform.end.demoText' | t }}</p><div><button type="button" class="rc-btn rc-btn-danger" (click)="sure().open()">{{ 'platform.end.demo' | t }}</button></div>
      } @else {
        <p>{{ 'platform.end.text' | t }}</p>
        <rc-load-state [of]="backup" />
        <ol>
          <li><strong>{{ 'platform.end.step1' | t }}</strong>
            @if (backup.hasValue() && backup.value(); as b) {<p><span class="rc-badge" [class.rc-badge-success]="b.status === 'ready'" [class.rc-badge-danger]="b.status === 'failed'">{{ status[b.status] | t }}</span> {{ b.createdAt | date: 'd MMM y, HH:mm' }}@if (b.status === 'ready') { · {{ 'platform.end.rows' | t: { n: b.rows } }}}</p>}
            <button type="button" class="rc-btn" [disabled]="state.busy() || making()" (click)="start()">{{ 'platform.end.make' | t }}</button></li>
          <li><strong>{{ 'platform.end.step2' | t }}</strong>@if (ready()?.downloadedAt; as at) {<p class="rc-muted">{{ 'platform.end.downloaded' | t: { date: (at | date: 'd MMM y, HH:mm') ?? '' } }}</p>}
            <button type="button" class="rc-btn" [disabled]="!ready()" (click)="ask()"><rc-icon name="download" />{{ 'platform.end.download' | t }}</button></li>
          <li><strong>{{ 'platform.end.step3' | t }}</strong><p class="rc-muted">{{ 'platform.end.step3Text' | t }}</p>
            <button type="button" class="rc-btn rc-btn-danger" [disabled]="!ready()?.downloadedAt" (click)="askDelete()">{{ 'platform.end.delete' | t }}</button></li>
        </ol>
      }
    </section>
    <rc-dialog #demo [heading]="'platform.end.demo' | t"><p>{{ 'platform.end.demoSure' | t: { name: clinic().name } }}</p>
      <button rcDialogActions type="button" class="rc-btn" (click)="demo.close()">{{ 'platform.cancel' | t }}</button><button rcDialogActions type="button" class="rc-btn rc-btn-danger" [disabled]="state.busy()" [attr.aria-busy]="state.busy()" (click)="deleteDemo()">{{ 'platform.end.demo' | t }}</button></rc-dialog>
    <rc-dialog #proof [heading]="'platform.end.download' | t">
      <form id="backup-form" class="rc-stack" [formGroup]="form" (ngSubmit)="download()" novalidate><p>{{ 'platform.end.proof' | t }}</p>
        @if (proving.summary()) {<rc-alert [requestId]="proving.requestId()">{{ proving.summary() }}</rc-alert>}
        <rc-field [label]="'platform.end.password' | t" [error]="proving.error('password')" [required]="true"><input rcInput type="password" formControlName="password" autocomplete="current-password" /></rc-field>
        <rc-field [label]="'platform.end.code' | t" [hint]="'platform.end.codeHint' | t" [error]="proving.error('code')"><input rcInput formControlName="code" autocomplete="one-time-code" /></rc-field></form>
      <button rcDialogActions type="button" class="rc-btn" (click)="proof.close()">{{ 'platform.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="backup-form" class="rc-btn rc-btn-primary" [disabled]="proving.busy()" [attr.aria-busy]="proving.busy()">{{ 'platform.end.download' | t }}</button></rc-dialog>
    <rc-dialog #remove [heading]="'platform.end.sure' | t: { name: clinic().name }">
      <form id="delete-form" class="rc-stack" [formGroup]="last" (ngSubmit)="delete()" novalidate>
        <rc-alert kind="warning">{{ 'platform.end.warning' | t }}</rc-alert>
        @if (deleting.summary()) {<rc-alert [requestId]="deleting.requestId()">{{ deleting.summary() }}</rc-alert>}
        <rc-field [label]="'platform.end.file' | t" [hint]="'platform.end.fileHint' | t" [error]="deleting.error('sha256')" [required]="true"><input rcInput #file type="file" accept=".zip" (change)="check(file.files?.[0])" /></rc-field>
        <p role="status">@if (checked() !== null) {{{ 'platform.end.checking' | t: { n: checked() ?? 0 } }}} @else if (last.controls.sha256.value) {{{ 'platform.end.checked' | t }}}</p>
        <rc-field [label]="'platform.end.slug' | t: { slug: clinic().slug }" [error]="deleting.error('slug')" [required]="true"><input rcInput formControlName="slug" autocomplete="off" autocapitalize="none" spellcheck="false" /></rc-field>
        <rc-field [label]="'platform.field.reason' | t" [error]="deleting.error('reason')" [required]="true"><input rcInput formControlName="reason" autocomplete="off" /></rc-field>
        <rc-field [label]="'platform.end.password' | t" [error]="deleting.error('password')" [required]="true"><input rcInput type="password" formControlName="password" autocomplete="current-password" /></rc-field>
        <rc-field [label]="'platform.end.code' | t" [hint]="'platform.end.codeHint' | t" [error]="deleting.error('code')"><input rcInput formControlName="code" autocomplete="one-time-code" /></rc-field></form>
      <button rcDialogActions type="button" class="rc-btn" (click)="remove.close()">{{ 'platform.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="delete-form" class="rc-btn rc-btn-danger" [disabled]="deleting.busy() || checked() !== null" [attr.aria-busy]="deleting.busy()">{{ 'platform.end.delete' | t }}</button></rc-dialog>
  `,
  styles: `p { margin: 0; } ol { display: grid; gap: var(--rc-space-4); margin: 0; padding-inline-start: var(--rc-space-6); } li > * { margin-block-start: var(--rc-space-2); } li > strong { display: block; margin: 0; }`,
})
export class ClinicEnd {
  readonly clinic = input.required<ClinicDetail>();
  private readonly api = inject(PlatformApi);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly status = STATUS;
  protected readonly sure = viewChild.required<Dialog>('demo');
  private readonly proof = viewChild.required<Dialog>('proof');
  private readonly removal = viewChild.required<Dialog>('remove');
  protected readonly backup = resource({ params: () => (this.clinic().isDemo ? undefined : this.clinic().id), loader: ({ params }) => this.api.backup(params) });
  private readonly now = () => (this.backup.hasValue() ? this.backup.value() : null);
  protected readonly making = () => ['queued', 'working'].includes(this.now()?.status ?? '');
  protected readonly ready = () => (this.now()?.status === 'ready' ? this.now() : null);
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly form = this.fb.group({ password: ['', Validators.required], code: [''] });
  protected readonly proving = new FormState(this.form);
  protected readonly last = this.fb.group({ sha256: ['', Validators.required], slug: ['', Validators.required], reason: ['', [Validators.required, Validators.minLength(3)]], password: ['', Validators.required], code: [''] });
  protected readonly deleting = new FormState(this.last);
  /** Percent of the file that is read; null when nothing is being read. */
  protected readonly checked = signal<number | null>(null);

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      clearTimeout(timer);
      if (this.making()) timer = setTimeout(() => this.backup.reload(), 4000);
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(timer));
  }
  protected async start(): Promise<void> {
    await this.state.submit(() => this.api.startBackup(this.clinic().id));
    this.backup.reload();
  }
  protected ask(): void {
    this.form.reset();
    this.proving.reset();
    this.proof().open();
  }
  protected async download(): Promise<void> {
    const { password, code } = this.form.getRawValue();
    const file = await this.proving.submit(() => this.api.openBackup(this.clinic().id, { password, ...(code ? { code } : {}) }));
    if (!file) return;
    const a = document.createElement('a');
    a.href = file.url;
    a.download = '';
    a.click();
    this.proof().close();
    this.form.reset();
    this.backup.reload();
  }
  protected askDelete(): void {
    this.last.reset();
    this.deleting.reset();
    this.removal().open();
  }
  /** Read here, not sent: only the checksum goes to the server, which knows what it must be. */
  protected async check(file: File | undefined): Promise<void> {
    const field = this.last.controls.sha256;
    field.reset();
    if (!file) return;
    this.checked.set(0);
    try {
      field.setValue(await sha256(file, (part) => this.checked.set(Math.round(part * 100))));
    } catch (e) {
      this.toasts.error((e as Error).message);
    } finally {
      this.checked.set(null);
    }
  }
  protected async delete(): Promise<void> {
    const { code, ...rest } = this.last.getRawValue();
    if ((await this.deleting.submit(() => this.api.deleteClinic(this.clinic().id, { ...rest, ...(code ? { code } : {}) }))) === undefined) return;
    this.removal().close();
    this.gone();
  }
  protected async deleteDemo(): Promise<void> {
    if ((await this.state.submit(() => this.api.deleteDemo(this.clinic().id))) === undefined) return void this.sure().close();
    this.sure().close();
    this.gone();
  }
  private gone(): void {
    this.toasts.success(this.i18n.t('platform.end.done', { name: this.clinic().name }));
    void this.router.navigate(['/platform/clinics']);
  }
}
