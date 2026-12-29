import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Copy, PatientLine } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, I18n, listPages, TranslatePipe } from '@rivecore/web-core';
import { AdministrationApi } from '../administration-api';
import { injectSaved } from '../forms';
import { PatientFinder } from '../patients/patient-finder';
import en from './en.json';

const STATUS: Record<Copy['status'], string> = { queued: 'staff.copies.queued', working: 'staff.copies.working', ready: 'staff.copies.ready', failed: 'staff.copies.failed', gone: 'staff.copies.gone' };

/** An owner takes a copy of the data along (CS-11): everything, or the record of one patient who asks for it. */
@Component({
  selector: 'rc-copies',
  imports: [Alert, DatePipe, Dialog, Field, Icon, InputDirective, LoadState, Pager, PatientFinder, ReactiveFormsModule, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <p>{{ 'staff.copies.text' | t }}</p>
    <div class="rc-row"><button type="button" class="rc-btn rc-btn-primary" (click)="ask(null)">{{ 'staff.copies.all' | t }}</button>
      @if (patients()) {<button type="button" class="rc-btn" (click)="finding.set(true); finder.open()">{{ 'staff.copies.patient' | t }}</button>}</div>
    <rc-load-state [of]="copies" />
    @if (copies.hasValue() && copies.value().length) {
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.copies.title' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.copies.of' | t }}</th><th scope="col">{{ 'staff.copies.asked' | t }}</th><th scope="col">{{ 'staff.field.status' | t }}</th><th scope="col" class="rc-num">{{ 'staff.copies.size' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
        <tbody>@for (c of pages.rows(); track c.id) {
          <tr><th scope="row">{{ c.patient ?? ('staff.copies.everything' | t) }}</th><td>{{ c.createdAt | date: 'd MMM y, HH:mm' }}</td>
            <td><span class="rc-badge" [class.rc-badge-success]="c.status === 'ready'" [class.rc-badge-danger]="c.status === 'failed'">{{ status[c.status] | t }}</span>
              @if (c.status === 'ready' && c.expiresAt) {<br /><span class="rc-muted">{{ 'staff.copies.until' | t: { date: (c.expiresAt | date: 'd MMM y') ?? '' } }}</span>}</td>
            <td class="rc-num">{{ c.sizeBytes === null ? '' : ('staff.copies.mb' | t: { n: megabytes(c.sizeBytes) }) }}</td>
            <td>@if (c.status === 'ready') {<button type="button" class="rc-btn" (click)="ask(c)"><rc-icon name="download" />{{ 'staff.copies.download' | t }}</button>}</td></tr>
        }</tbody></table></div><rc-pager [of]="pages" />
    }
    <rc-dialog #finder [heading]="'staff.copies.patient' | t" (closed)="finding.set(false)">
      @if (finding()) {<rc-patient-finder [pick]="true" (picked)="picked($event)" />}
      <button rcDialogActions type="button" class="rc-btn" (click)="finder.close()">{{ 'staff.close' | t }}</button>
    </rc-dialog>
    <rc-dialog #proof [heading]="(target() ? 'staff.copies.download' : 'staff.copies.make') | t">
      <form id="copy-form" class="rc-stack" [formGroup]="form" (ngSubmit)="send()" novalidate>
        <p>@if (target()) {{{ 'staff.copies.downloadText' | t }}} @else if (patient()) {{{ 'staff.copies.makePatient' | t: { name: patient()?.fullName ?? '' } }}} @else {{{ 'staff.copies.makeAll' | t }}}</p>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'staff.copies.password' | t" [error]="state.error('password')" [required]="true"><input rcInput type="password" formControlName="password" autocomplete="current-password" /></rc-field>
        <rc-field [label]="'staff.copies.code' | t" [hint]="'staff.copies.codeHint' | t" [error]="state.error('code')"><input rcInput formControlName="code" autocomplete="one-time-code" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="proof.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="copy-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ (target() ? 'staff.copies.download' : 'staff.copies.make') | t }}</button>
    </rc-dialog>
  `,
})
export class CopiesView {
  /** Also a copy of one patient's record. */
  readonly patients = input(true);
  private readonly api = inject(AdministrationApi);
  private readonly notices = injectSaved();
  protected readonly status = STATUS;
  protected readonly copies = resource({ loader: () => this.api.copies() });
  protected readonly pages = listPages(() => (this.copies.hasValue() ? this.copies.value() : []));
  protected readonly finder = viewChild.required<Dialog>('finder');
  private readonly proof = viewChild.required<Dialog>('proof');
  protected readonly finding = signal(false);
  protected readonly patient = signal<PatientLine | null>(null);
  /** The copy to download; null: a new one is asked for. */
  protected readonly target = signal<Copy | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({ password: ['', Validators.required], code: [''] });
  protected readonly state = new FormState(this.form);

  constructor() {
    inject(I18n).add(en);
    let timer: ReturnType<typeof setTimeout> | undefined;
    // While one is being made, look again.
    effect(() => {
      clearTimeout(timer);
      if (this.copies.hasValue() && this.copies.value().some((c) => c.status === 'queued' || c.status === 'working')) timer = setTimeout(() => this.copies.reload(), 4000);
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(timer));
  }
  protected megabytes = (bytes: number) => Math.max(0.1, bytes / 1_048_576).toFixed(1);
  protected ask(copy: Copy | null, patient: PatientLine | null = null): void {
    this.target.set(copy);
    this.patient.set(patient);
    this.form.reset();
    this.state.reset();
    this.proof().open();
  }
  protected picked(patient: PatientLine): void {
    this.finder().close();
    this.ask(null, patient);
  }
  protected async send(): Promise<void> {
    const { password, code } = this.form.getRawValue(), proof = { password, ...(code ? { code } : {}) }, copy = this.target();
    if (copy) {
      const file = await this.state.submit(() => this.api.openCopy(copy.id, proof));
      if (!file) return;
      const a = document.createElement('a');
      a.href = file.url;
      a.download = '';
      a.click(); // the browser's own download; the archive never passes through this page
    } else {
      if (!(await this.state.submit(() => this.api.askCopy(this.patient()?.id ?? null, proof)))) return;
      this.notices.saved();
    }
    this.proof().close();
    this.form.reset(); // the password does not stay
    this.copies.reload();
  }
}
