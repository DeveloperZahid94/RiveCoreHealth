import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, resource, viewChild } from '@angular/core';
import { FormBuilder, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { GrantScope, SupportGrant, SupportScope } from '@rivecore/contracts';
import { Alert, Dialog, Field, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi } from './platform-api';

const STATUS: Record<SupportGrant['status'], { label: string; badge: string }> = {
  asked: { label: 'platform.support.asked', badge: 'rc-badge-warning' }, given: { label: 'platform.support.given', badge: 'rc-badge-success' }, refused: { label: 'platform.support.refused', badge: '' }, ended: { label: 'platform.support.ended', badge: '' },
};

/** Requests to look into a clinic (docs 6.6): of one clinic, where a new one can be made, or of all. */
@Component({
  selector: 'rc-support-list',
  imports: [Alert, DatePipe, Dialog, Field, InputDirective, LoadState, Pager, ReactiveFormsModule, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (clinic() && api.supports()) {<div><button type="button" class="rc-btn" (click)="ask()">{{ 'platform.support.ask' | t }}</button></div>}
    @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
    <rc-load-state [of]="grants" />
    @if (grants.hasValue()) {
      @if (grants.value().length) {
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.support.title' | t"><table class="rc-table">
          <thead><tr>@if (!clinic()) {<th scope="col">{{ 'platform.audit.clinic' | t }}</th>}<th scope="col">{{ 'platform.audit.who' | t }}</th><th scope="col">{{ 'platform.audit.reason' | t }}</th><th scope="col">{{ 'platform.clinics.status' | t }}</th><th scope="col">{{ 'platform.action' | t }}</th></tr></thead>
          <tbody>@for (g of pages.rows(); track g.id) {
            <tr>@if (!clinic()) {<th scope="row"><a [routerLink]="['/platform/clinics', g.clinicId]">{{ g.clinic }}</a></th>}
              <td>{{ g.admin }}<br /><span class="rc-muted">{{ g.createdAt | date: 'd MMM y, HH:mm' }}</span></td><td>{{ g.reason }}<br /><span class="rc-muted">{{ scopeLabel[g.scope] | t: { name: g.viewAs ?? '' } }}, {{ 'platform.support.minutes' | t: { n: g.minutes } }}</span></td>
              <td><span class="rc-badge" [class]="status[g.status].badge">{{ status[g.status].label | t }}</span>@if (g.status === 'given') {<br /><span class="rc-muted">{{ 'platform.support.until' | t: { time: (g.expiresAt | date: 'HH:mm') ?? '' } }}</span>}</td>
              <td><div class="rc-row">
                @if (g.mine && g.status === 'given') {<button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" (click)="open(g)">{{ 'platform.support.open' | t }}</button>}
                @if (g.mine && (g.status === 'given' || g.status === 'asked')) {<button type="button" class="rc-btn" [disabled]="state.busy()" (click)="run(api.endSupport(g.id))">{{ (g.status === 'given' ? 'platform.support.end' : 'platform.support.takeBack') | t }}</button>}
                @if (!g.mine && g.status === 'asked' && g.byColleague && api.supports()) {<button type="button" class="rc-btn" [disabled]="state.busy()" (click)="run(api.answerSupport(g.id, true))">{{ 'platform.support.allow' | t }}</button><button type="button" class="rc-btn" [disabled]="state.busy()" (click)="run(api.answerSupport(g.id, false))">{{ 'platform.support.refuse' | t }}</button>}
              </div></td></tr>
          }</tbody></table></div><rc-pager [of]="pages" />
      } @else {<p class="rc-muted">{{ 'platform.support.none' | t }}</p>}
    }
    <rc-dialog [heading]="'platform.support.ask' | t">
      <form id="ask-form" class="rc-stack" [formGroup]="form" (ngSubmit)="send()" novalidate>
        <p>{{ 'platform.support.askText' | t }}</p>
        @if (asking.summary()) {<rc-alert [requestId]="asking.requestId()">{{ asking.summary() }}</rc-alert>}
        <rc-field [label]="'platform.field.reason' | t" [hint]="'platform.support.reasonHint' | t" [error]="asking.error('reason')" [required]="true"><textarea rcInput rows="3" formControlName="reason"></textarea></rc-field>
        <rc-field [label]="'platform.support.scope' | t"><select rcInput formControlName="scope"><option value="setup">{{ 'platform.support.setup' | t }}</option><option value="records">{{ 'platform.support.records' | t }}</option></select></rc-field>
        <rc-field [label]="'platform.support.time' | t"><select rcInput formControlName="minutes">@for (n of [30, 60, 120, 240]; track n) {<option [ngValue]="n">{{ 'platform.support.minutes' | t: { n } }}</option>}</select></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'platform.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="ask-form" class="rc-btn rc-btn-primary" [disabled]="asking.busy()" [attr.aria-busy]="asking.busy()">{{ 'platform.support.send' | t }}</button>
    </rc-dialog>
  `,
})
export class SupportList {
  readonly clinic = input<string>();
  protected readonly api = inject(PlatformApi);
  protected readonly status = STATUS;
  protected readonly scopeLabel: Record<GrantScope, string> = { setup: 'platform.support.setup', records: 'platform.support.records', person: 'platform.support.person' };
  protected readonly grants = resource({ params: computed(() => ({ clinic: this.clinic() })), loader: ({ params }) => this.api.support(params.clinic) });
  protected readonly pages = listPages(() => (this.grants.hasValue() ? this.grants.value() : []));
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly form = inject(NonNullableFormBuilder).group({ reason: ['', [Validators.required, Validators.minLength(10)]], scope: ['setup' as SupportScope], minutes: [60] });
  protected readonly asking = new FormState(this.form);

  protected ask(): void {
    this.form.reset();
    this.asking.reset();
    this.dialog().open();
  }
  protected async send(): Promise<void> {
    if (!(await this.asking.submit(() => this.api.askSupport(this.clinic() ?? '', this.form.getRawValue())))) return;
    this.dialog().close();
    this.grants.reload();
  }
  protected async run(work: Promise<unknown>): Promise<void> {
    await this.state.submit(() => work);
    this.grants.reload();
  }
  /** The clinic opens in a window of its own, signed in as a guest. The code works once, for one minute. */
  protected async open(g: SupportGrant): Promise<void> {
    const w = window.open('', '_blank'); // now, while the browser still sees the click
    if (w) w.opener = null;
    const answer = await this.state.submit(() => this.api.openSupport(g.id));
    if (answer && w) w.location.href = `/support#${answer.code}`;
    else w?.close();
    this.grants.reload();
  }
}
