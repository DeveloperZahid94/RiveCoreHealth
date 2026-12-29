import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { Payroll } from '@rivecore/contracts';
import { localDay } from '@rivecore/domain';
import { Alert, Avatar, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, Pager, Stat, TableCards } from '@rivecore/ui';
import { FormState, I18n, listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BillingApi } from '../billing-api';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { saveCsv } from '../csv-file';
import { injectSaved } from '../forms';
import { MoneyPipe } from '../money';
import { TeamApi } from '../team-api';
import { ExtraForm } from './extra-form';
import { PayForm } from './pay-form';
import { PayLines } from './pay-lines';
import { StepPicker } from './step-picker';
import { addDays, addMonths, monthName, PAY_KIND } from './team-text';

/** Salaries of a month, worked out from attendance: check, approve, pay (PY-2 to PY-6). */
@Component({
  selector: 'rc-salaries',
  imports: [Alert, Avatar, BranchPicker, DayPipe, Dialog, EmptyState, ExtraForm, Field, Icon, InputDirective, LoadState, MoneyPipe, Pager, PayForm, PayLines, ReactiveFormsModule, RouterLink, Stat, StepPicker, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.pay.title' | t }}</h1><div class="rc-row"><rc-branch-picker /><rc-step-picker [text]="name(month())" (step)="move($event)" /></div></div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      <ol class="steps" [attr.aria-label]="'staff.pay.progress' | t">@for (s of steps(); track s.label) {<li [class.done]="s.done" [attr.aria-current]="s.now ? 'step' : null"><span aria-hidden="true">@if (s.done) {<rc-icon name="check" />} @else {{{ $index + 1 }}}</span>{{ s.label | t }}</li>}</ol>
      <ul class="rc-stats">
        <li><rc-stat icon="money" tone="brand" [value]="d.net | money" [label]="'staff.pay.toPay' | t" /></li><li><rc-stat icon="wallet" tone="info" [value]="d.gross | money" [label]="'staff.pay.earned' | t" /></li><li><rc-stat icon="users" tone="plain" [value]="d.people.length" [label]="'staff.team.people' | t" /></li>
      </ul>
      @if (d.status === 'draft') {
        @for (w of warnings(); track w.text) {<rc-alert kind="warning">{{ w.text | t: { n: w.n } }}</rc-alert>}
        @if (!clinic.readOnly()) {<section class="next rc-card"><p>{{ (d.ended ? 'staff.pay.draftText' : 'staff.pay.notEnded') | t }}</p><button type="button" class="rc-btn rc-btn-primary" [disabled]="busy() || !d.people.length" (click)="approving.open()">{{ 'staff.pay.approve' | t }}</button></section>}
      } @else {
        <section class="next rc-card"><p>{{ 'staff.pay.approvedBy' | t: { name: d.run?.approvedBy ?? '', day: (d.run?.approvedOn ?? '' | day) } }}@if (d.run?.paidOn; as p) {<br /><strong>{{ 'staff.pay.paidOn' | t: { day: (p | day) } }}@if (d.run.method) {, {{ d.run.method }}}</strong>}</p>
          @if (!clinic.readOnly()) {<div class="rc-row"><button type="button" class="rc-btn" (click)="reopen()">{{ 'staff.pay.reopen' | t }}</button>@if (d.status === 'approved') {<button type="button" class="rc-btn rc-btn-primary" (click)="pay()">{{ 'staff.pay.pay' | t }}</button>}</div>}</section>
      }
      @if (d.people.length) {
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.pay.title' | t"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.team.person' | t }}</th><th scope="col" class="rc-num">{{ 'staff.team.daysWorked' | t }}</th><th scope="col" class="rc-num">{{ 'staff.team.daysLeave' | t }}</th><th scope="col" class="rc-num">{{ 'staff.team.day.absent' | t }}</th><th scope="col" class="rc-num">{{ 'staff.pay.gross' | t }}</th><th scope="col" class="rc-num">{{ 'staff.pay.net' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
          <tbody>@for (p of pages.rows(); track p.userId) {<tr><th scope="row"><span class="who"><rc-avatar [name]="p.name" />{{ p.name }}</span></th><td class="rc-num">{{ p.days.worked + p.days.extra }} / {{ p.days.due }}</td><td class="rc-num">{{ p.days.leavePaid + p.days.leaveUnpaid }}</td><td class="rc-num">{{ p.days.absent }}</td><td class="rc-num">{{ p.gross | money }}</td><td class="rc-num"><strong>{{ p.net | money }}</strong></td>
            <td><button type="button" class="rc-btn" [attr.aria-label]="'staff.openLabel' | t: { name: p.name }" (click)="show(p.userId)">{{ 'staff.open' | t }}</button></td></tr>}</tbody></table></div><rc-pager [of]="pages" />
        <div><button type="button" class="rc-btn" [disabled]="busy()" (click)="save()">{{ 'staff.frame.csv' | t }}</button></div>
      } @else {<rc-empty-state icon="money" [heading]="'staff.pay.nobody' | t" [text]="'staff.pay.nobodyText' | t" />}
      <section class="rc-stack" aria-labelledby="rates"><h2 id="rates">{{ 'staff.pay.rates' | t }}</h2>
        <div class="rc-table-wrap" tabindex="0" role="region" aria-labelledby="rates"><table class="rc-table"><thead><tr><th scope="col">{{ 'staff.team.person' | t }}</th><th scope="col">{{ 'staff.pay.paidBy' | t }}</th><th scope="col" class="rc-num">{{ 'staff.pay.rate' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
          <tbody>@for (p of team.rows(); track p.id) {<tr><th scope="row">{{ p.name }}</th><td>@if (p.pay) {{{ kinds[p.pay.kind] | t }}} @else {<span class="rc-badge rc-badge-warning"><rc-icon name="alert" />{{ 'staff.pay.notSet' | t }}</span>}</td><td class="rc-num">@if (p.pay) {{{ p.pay.rate | money }}}</td>
            <td>@if (!clinic.readOnly()) {<button type="button" class="rc-btn" [attr.aria-label]="('staff.pay.set' | t) + ': ' + p.name" (click)="form().open(p)">{{ 'staff.pay.set' | t }}</button>}</td></tr>} @empty {<tr><td colspan="4">{{ 'staff.pay.noTeam' | t }}</td></tr>}</tbody></table></div><rc-pager [of]="team" /></section>
      <rc-pay-form (saved)="data.reload()" /><rc-extra-form [month]="month()" [today]="d.today" [methods]="d.methods" (saved)="data.reload()" />
    }
    <rc-dialog #one [heading]="picked()?.name ?? ''">
      @if (picked(); as p) {<rc-pay-lines [pay]="p" [removable]="draft() && !clinic.readOnly()" (removed)="removeExtra($event)" />}
      @if (draft() && !clinic.readOnly()) {<button rcDialogActions type="button" class="rc-btn" (click)="one.close(); extra().open(picked()!)">{{ 'staff.pay.addExtra' | t }}</button>}
      @if (picked()?.slipId; as id) {<a rcDialogActions class="rc-btn" [routerLink]="['/team/payslip', id]" (click)="one.close()">{{ 'staff.pay.slip' | t }}</a>}
      <button rcDialogActions type="button" class="rc-btn" (click)="one.close()">{{ 'staff.close' | t }}</button>
    </rc-dialog>
    <rc-dialog #approving [heading]="'staff.pay.approve' | t"><p>{{ 'staff.pay.approveText' | t: { month: name(month()) } }}</p>
      <button rcDialogActions type="button" class="rc-btn" (click)="approving.close()">{{ 'staff.cancel' | t }}</button><button rcDialogActions type="button" class="rc-btn rc-btn-primary" [disabled]="busy()" (click)="approve()">{{ 'staff.pay.approve' | t }}</button></rc-dialog>
    <rc-dialog #paying [heading]="'staff.pay.pay' | t">
      <form id="payout-form" class="rc-stack" [formGroup]="payForm" (ngSubmit)="payOut()" novalidate><p>{{ 'staff.pay.payText' | t }}</p>
        @if (payState.summary()) {<rc-alert [requestId]="payState.requestId()">{{ payState.summary() }}</rc-alert>}
        <div class="rc-fields"><rc-field [label]="'staff.pay.givenOn' | t" [error]="payState.error('day')" [required]="true"><input rcInput type="date" [max]="data.value()?.today" formControlName="day" /></rc-field>
          <rc-field [label]="'staff.pay.method' | t" [error]="payState.error('methodId')" [required]="true"><select rcInput formControlName="methodId">@for (m of data.value()?.methods; track m.id) {<option [value]="m.id">{{ m.name }}</option>}</select></rc-field></div></form>
      <button rcDialogActions type="button" class="rc-btn" (click)="paying.close()">{{ 'staff.cancel' | t }}</button><button rcDialogActions type="submit" form="payout-form" class="rc-btn rc-btn-primary" [disabled]="payState.busy()">{{ 'staff.pay.pay' | t }}</button></rc-dialog>
    <rc-dialog #opening [heading]="'staff.pay.reopen' | t">
      <form id="reopen-form" class="rc-stack" [formGroup]="openForm" (ngSubmit)="openAgain()" novalidate><p>{{ (data.value()?.status === 'paid' ? 'staff.pay.reopenPaid' : 'staff.pay.reopenText') | t }}</p>
        @if (openState.summary()) {<rc-alert [requestId]="openState.requestId()">{{ openState.summary() }}</rc-alert>}
        <rc-field [label]="'staff.team.reason' | t" [error]="openState.error('reason')" [required]="true"><input rcInput maxlength="300" formControlName="reason" autocomplete="off" /></rc-field></form>
      <button rcDialogActions type="button" class="rc-btn" (click)="opening.close()">{{ 'staff.cancel' | t }}</button><button rcDialogActions type="submit" form="reopen-form" class="rc-btn rc-btn-danger" [disabled]="openState.busy()">{{ 'staff.pay.reopen' | t }}</button></rc-dialog>
  `,
  styles: `
    .rc-page-head { margin: 0; } h2 { font-size: 1.125rem; } .who { display: flex; align-items: center; gap: var(--rc-space-3); }
    .steps { display: flex; flex-wrap: wrap; gap: var(--rc-space-2) var(--rc-space-6); margin: 0; padding: 0; list-style: none; color: var(--rc-text-muted); } .steps li { display: flex; align-items: center; gap: var(--rc-space-2); } .steps span { display: grid; place-items: center; inline-size: 1.75rem; block-size: 1.75rem; border: 1px solid var(--rc-border-strong); border-radius: 50%; font-size: var(--rc-text-sm); font-weight: 600; }
    .steps .done span { border-color: transparent; background: var(--rc-success-soft); color: var(--rc-success); } .steps [aria-current] { color: var(--rc-text); font-weight: 600; } .steps [aria-current] span { border-color: var(--rc-brand); color: var(--rc-brand-strong); }
    .next { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--rc-space-3); padding: var(--rc-space-4) var(--rc-space-6); } .next p { flex: 1 1 18rem; margin: 0; }
  `,
})
export default class SalariesPage {
  private readonly api = inject(TeamApi);
  private readonly billing = inject(BillingApi);
  private readonly i18n = inject(I18n);
  private readonly notices = injectSaved();
  private readonly branch = inject(BranchStore);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly clinic = inject(ClinicStore);
  protected readonly form = viewChild.required(PayForm);
  protected readonly extra = viewChild.required(ExtraForm);
  private readonly one = viewChild.required<Dialog>('one');
  private readonly approving = viewChild.required<Dialog>('approving');
  private readonly paying = viewChild.required<Dialog>('paying');
  private readonly opening = viewChild.required<Dialog>('opening');
  protected readonly kinds = PAY_KIND;
  protected readonly name = monthName;
  protected readonly month = linkedSignal(() => localDay(new Date(), this.branch.branch()?.timezone ?? 'UTC').slice(0, 7));
  protected readonly data = resource({ params: () => { const branch = this.branch.id(); return branch ? { branch, month: this.month() } : undefined; }, loader: ({ params: p }) => this.api.payroll(p.branch, p.month) });
  protected readonly pages = listPages(() => (this.data.hasValue() ? this.data.value().people : []));
  protected readonly team = listPages(() => (this.data.hasValue() ? this.data.value().team : []));
  protected readonly draft = computed(() => this.data.value()?.status === 'draft');
  protected readonly steps = computed(() => {
    const at = ['draft', 'approved', 'paid'].indexOf(this.data.value()?.status ?? 'draft');
    return ['staff.pay.step.check', 'staff.pay.step.approve', 'staff.pay.step.pay'].map((label, i) => ({ label, done: i <= at - (at ? 0 : 1), now: at < 2 && i === (at ? at + 1 : 0) }));
  });
  protected readonly warnings = computed(() => {
    const d = this.data.value(), sum = (of: (p: Payroll['people'][number]) => number) => d?.people.reduce((n, p) => n + of(p), 0) ?? 0;
    return [{ text: 'staff.pay.warn.missed', n: sum((p) => p.days.missed) }, { text: 'staff.pay.warn.asked', n: d?.asked ?? 0 }, { text: 'staff.pay.warn.noRate', n: d?.team.filter((p) => !p.pay).length ?? 0 }].filter((w) => w.n);
  });
  protected readonly id = signal('');
  protected readonly picked = computed(() => this.data.value()?.people.find((p) => p.userId === this.id()));
  protected readonly busy = signal(false);
  protected readonly payForm = this.fb.group({ day: ['', Validators.required], methodId: ['', Validators.required] });
  protected readonly payState = new FormState(this.payForm);
  protected readonly openForm = this.fb.group({ reason: ['', Validators.required] });
  protected readonly openState = new FormState(this.openForm);

  protected move = (n: number) => this.month.update((m) => addMonths(m, n));
  protected show(id: string): void {
    this.id.set(id);
    this.one().open();
  }
  private async run(work: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    await work().then(() => this.notices.saved(), this.notices.failed);
    this.busy.set(false);
    this.data.reload();
  }
  protected removeExtra = (id: string) => this.run(() => this.api.cancelExtra(id));
  protected async approve(): Promise<void> {
    const branch = this.branch.id();
    if (branch) await this.run(() => this.api.approve(branch, this.month()));
    this.approving().close();
  }
  protected pay(): void {
    const d = this.data.value();
    this.payForm.reset({ day: d?.today ?? '', methodId: d?.methods[0]?.id ?? '' });
    this.payState.reset();
    this.paying().open();
  }
  protected async payOut(): Promise<void> {
    const run = this.data.value()?.run, v = this.payForm.getRawValue();
    if (!run || (await this.payState.submit(() => this.api.payOut(run.id, run.version, v.day, v.methodId))) === undefined) return;
    this.done(this.paying());
  }
  protected reopen(): void {
    this.openForm.reset();
    this.openState.reset();
    this.opening().open();
  }
  protected async openAgain(): Promise<void> {
    const run = this.data.value()?.run;
    if (!run || (await this.openState.submit(() => this.api.reopen(run.id, run.version, this.openForm.getRawValue().reason))) === undefined) return;
    this.done(this.opening());
  }
  private done(dialog: Dialog): void {
    dialog.close();
    this.notices.saved();
    this.data.reload();
  }
  protected async save(): Promise<void> {
    const branchId = this.branch.id(), t = (key: string) => this.i18n.t(key);
    if (!branchId) return;
    this.busy.set(true);
    try {
      const d = await this.billing.export<Payroll>('salaries', { from: `${this.month()}-01`, to: addDays(`${addMonths(this.month(), 1)}-01`, -1), branchId });
      saveCsv(`salaries-${this.month()}`, [[t('staff.team.person'), t('staff.pay.paidBy'), t('staff.pay.rate'), t('staff.team.daysWorked'), t('staff.team.daysLeave'), t('staff.team.day.absent'), t('staff.team.hours'), t('staff.pay.gross'), t('staff.pay.net')],
        ...d.people.map((p) => [p.name, t(PAY_KIND[p.kind]), p.rate, p.days.worked + p.days.extra, p.days.leavePaid + p.days.leaveUnpaid, p.days.absent, p.days.hours, p.gross, p.net])]);
    } catch (e) {
      this.notices.failed(e);
    } finally {
      this.busy.set(false);
    }
  }
}
