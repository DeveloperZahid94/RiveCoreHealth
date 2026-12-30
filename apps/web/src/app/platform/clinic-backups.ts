import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, output, resource, signal, viewChild } from '@angular/core';
import { FormBuilder, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import type { Backup, BackupKind, ClinicDetail } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { ApiError, FormState, I18n, listPages, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi, save, size } from './platform-api';
import { ProofFields, proofControls, proofOf } from './proof-fields';
import { RestoreDialog } from './restore-dialog';

const STATUS: Record<Backup['status'], { label: string; badge: string }> = {
  queued: { label: 'platform.end.queued', badge: '' }, working: { label: 'platform.end.working', badge: 'rc-badge-info' }, ready: { label: 'platform.end.ready', badge: 'rc-badge-success' },
  failed: { label: 'platform.end.failed', badge: 'rc-badge-danger' }, gone: { label: 'platform.end.gone', badge: '' },
};

/** Copies of a clinic, putting one back, and the end of a clinic (docs 10.7): never deleted without a checked backup. */
@Component({
  selector: 'rc-clinic-backups',
  imports: [Alert, DatePipe, Dialog, Field, Icon, InputDirective, LoadState, Pager, ProofFields, ReactiveFormsModule, RestoreDialog, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
    @if (deleting()) {<rc-alert kind="warning">{{ 'platform.end.deleting' | t }} <button type="button" class="rc-btn" [disabled]="state.busy()" (click)="cancel()">{{ 'platform.end.stop' | t }}</button></rc-alert>}
    <section class="rc-card rc-stack" aria-labelledby="c-copies">
      <h2 id="c-copies">{{ 'platform.backup.title' | t }}</h2>
      <p>{{ 'platform.backup.text' | t }}</p>
      <div class="rc-row">
        <button type="button" class="rc-btn" [disabled]="state.busy() || making('excel')" (click)="start('excel')"><rc-icon name="file" />{{ 'platform.backup.excel' | t }}</button>
        <button type="button" class="rc-btn" [disabled]="state.busy() || making('backup')" (click)="start('backup')"><rc-icon name="box" />{{ 'platform.backup.full' | t }}</button>
      </div>
      <rc-load-state [of]="backups" />
      @if (backups.hasValue()) {
        @if (backups.value().length) {
          <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.backup.title' | t"><table class="rc-table">
            <thead><tr><th scope="col">{{ 'platform.backup.made' | t }}</th><th scope="col">{{ 'platform.backup.kind' | t }}</th><th scope="col">{{ 'platform.clinics.status' | t }}</th><th scope="col">{{ 'platform.backup.size' | t }}</th><th scope="col">{{ 'platform.action' | t }}</th></tr></thead>
            <tbody>@for (b of pages.rows(); track b.id) {<tr>
              <th scope="row">{{ b.createdAt | date: 'd MMM y, HH:mm' }}@if (b.status === 'ready' && b.expiresAt) {<br /><span class="rc-muted">{{ 'platform.backup.until' | t: { date: (b.expiresAt | date: 'd MMM y') ?? '' } }}</span>}</th>
              <td>{{ (b.kind === 'excel' ? 'platform.backup.excelName' : 'platform.backup.fullName') | t }}</td>
              <td><span class="rc-badge" [class]="status[b.status].badge">{{ status[b.status].label | t }}</span>@if (b.error) {<br /><span class="rc-muted">{{ b.error }}</span>}</td>
              <td>@if (b.status === 'ready') {{{ size(b.sizeBytes ?? 0) }}<br /><span class="rc-muted">{{ 'platform.end.rows' | t: { n: b.rows } }}</span>}</td>
              <td>@if (b.status === 'ready') {<div class="rc-row"><button type="button" class="rc-btn" (click)="ask(b)"><rc-icon name="download" />{{ 'platform.end.download' | t }}</button>
                @if (b.kind === 'backup') {<button type="button" class="rc-btn" (click)="bringBack(b)">{{ 'platform.restore.go' | t }}</button>}</div>}</td></tr>}</tbody></table></div><rc-pager [of]="pages" />
        } @else {<p class="rc-muted">{{ 'platform.backup.none' | t }}</p>}
      }
    </section>
    <section class="rc-card rc-stack" aria-labelledby="c-end">
      <h2 id="c-end">{{ 'platform.end.title' | t }}</h2>
      <p>{{ (clinic().isDemo ? 'platform.end.demoText' : 'platform.end.text') | t }}</p>
      <div>@if (clinic().isDemo) {<button type="button" class="rc-btn rc-btn-danger" (click)="demo.open()">{{ 'platform.end.demo' | t }}</button>}
        @else {<button type="button" class="rc-btn rc-btn-danger" [disabled]="deleting()" (click)="askDelete()">{{ 'platform.end.delete' | t }}</button>}</div>
    </section>

    <rc-dialog #demo [heading]="'platform.end.demo' | t"><p>{{ 'platform.end.demoSure' | t: { name: clinic().name } }}</p>
      <button rcDialogActions type="button" class="rc-btn" (click)="demo.close()">{{ 'platform.cancel' | t }}</button><button rcDialogActions type="button" class="rc-btn rc-btn-danger" [disabled]="state.busy()" [attr.aria-busy]="state.busy()" (click)="deleteDemo(demo)">{{ 'platform.end.demo' | t }}</button></rc-dialog>
    <rc-dialog #proof [heading]="'platform.end.download' | t">
      <form id="backup-form" class="rc-stack" [formGroup]="form" (ngSubmit)="download()" novalidate><p>{{ 'platform.end.proof' | t }}</p><rc-proof-fields [form]="form" [state]="proving" /></form>
      <button rcDialogActions type="button" class="rc-btn" (click)="proof.close()">{{ 'platform.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="backup-form" class="rc-btn rc-btn-primary" [disabled]="proving.busy()" [attr.aria-busy]="proving.busy()">{{ 'platform.end.download' | t }}</button></rc-dialog>
    <rc-dialog #remove [heading]="'platform.end.sure' | t: { name: clinic().name }">
      <form id="delete-form" class="rc-stack" [formGroup]="last" (ngSubmit)="delete()" novalidate>
        <rc-alert kind="warning">{{ 'platform.end.warning' | t }}</rc-alert>
        <div class="rc-fields"><rc-field [label]="'platform.end.slug' | t: { slug: clinic().slug }" [error]="removing.error('slug')" [required]="true"><input rcInput formControlName="slug" autocomplete="off" autocapitalize="none" spellcheck="false" /></rc-field>
          <rc-field [label]="'platform.field.reason' | t" [error]="removing.error('reason')" [required]="true"><input rcInput formControlName="reason" autocomplete="off" /></rc-field></div>
        <rc-proof-fields [form]="$any(last)" [state]="removing" />
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="remove.close()">{{ 'platform.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="delete-form" class="rc-btn rc-btn-danger" [disabled]="removing.busy()" [attr.aria-busy]="removing.busy()">{{ 'platform.end.delete' | t }}</button></rc-dialog>
    <rc-restore-dialog (restored)="changed.emit()" />
  `,
  styles: `p { margin: 0; }`,
})
export class ClinicBackups {
  readonly clinic = input.required<ClinicDetail>();
  readonly changed = output();
  private readonly api = inject(PlatformApi);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly status = STATUS;
  protected readonly size = size;
  private readonly proof = viewChild.required<Dialog>('proof');
  private readonly removal = viewChild.required<Dialog>('remove');
  private readonly restoring = viewChild.required(RestoreDialog);
  private readonly id = () => this.clinic().id;
  protected readonly backups = resource({ params: () => this.id(), loader: ({ params }) => this.load(params) });
  private readonly all = () => (this.backups.hasValue() ? this.backups.value() : []);
  protected readonly pages = listPages(this.all);
  protected readonly making = (kind?: BackupKind) => this.all().some((b) => (b.status === 'queued' || b.status === 'working') && (!kind || b.kind === kind));
  protected readonly deleting = () => this.all().some((b) => b.deleting);
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  private readonly chosen = signal<Backup | null>(null);
  protected readonly form = this.fb.group(proofControls(this.fb));
  protected readonly proving = new FormState(this.form);
  protected readonly last = this.fb.group({ slug: ['', Validators.required], reason: ['', [Validators.required, Validators.minLength(3)]], ...proofControls(this.fb) });
  protected readonly removing = new FormState(this.last);

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      clearTimeout(timer);
      if (this.making() || this.deleting()) timer = setTimeout(() => this.backups.reload(), 4000);
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(timer));
  }
  /** While it is being deleted, "not found" is the good end of it. */
  private async load(id: string): Promise<Backup[]> {
    const wasDeleting = this.ending;
    return this.api.backups(id).then((all) => { this.ending = all.some((b) => b.deleting); return all; }, (e: unknown) => {
      if (!(wasDeleting && e instanceof ApiError && e.status === 404)) throw e;
      this.gone();
      return [];
    });
  }
  private ending = false;

  protected async start(kind: BackupKind): Promise<void> {
    await this.state.submit(() => this.api.startBackup(this.id(), kind));
    this.backups.reload();
  }
  protected ask(b: Backup): void {
    this.chosen.set(b);
    this.form.reset();
    this.proving.reset();
    this.proof().open();
  }
  protected async download(): Promise<void> {
    const file = await this.proving.submit(() => this.api.openBackup(this.id(), this.chosen()?.id ?? '', proofOf(this.form.getRawValue())));
    if (!file) return;
    save(file.url);
    this.proof().close();
    this.form.reset();
    this.backups.reload();
  }
  protected bringBack = (b: Backup) => void this.restoring().open(() => this.api.lookAtBackup(this.id(), b.id));
  protected askDelete(): void {
    this.last.reset();
    this.removing.reset();
    this.removal().open();
  }
  protected async delete(): Promise<void> {
    const { slug, reason, ...proof } = this.last.getRawValue();
    if ((await this.removing.submit(() => this.api.deleteClinic(this.id(), { slug, reason, ...proofOf(proof) }))) === undefined) return;
    this.removal().close();
    this.last.reset();
    this.ending = true;
    this.backups.reload();
  }
  protected async cancel(): Promise<void> {
    await this.state.submit(() => this.api.cancelDelete(this.id()));
    this.ending = false;
    this.changed.emit();
    this.backups.reload();
  }
  protected async deleteDemo(dialog: Dialog): Promise<void> {
    const done = await this.state.submit(() => this.api.deleteDemo(this.id()));
    dialog.close();
    if (done !== undefined) this.gone();
  }
  private gone(): void {
    this.toasts.success(this.i18n.t('platform.end.done', { name: this.clinic().name }));
    void this.router.navigate(['/platform/clinics']);
  }
}
