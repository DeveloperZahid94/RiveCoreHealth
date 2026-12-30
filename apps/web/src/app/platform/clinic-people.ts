import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { ClinicDetail, ClinicPerson } from '@rivecore/contracts';
import { Alert, Dialog, Field, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { TemporaryPasswordDialog } from '@rivecore/web-auth';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { PERSON_LABEL } from './labels';
import { PlatformApi } from './platform-api';
import { ProofFields, proofControls, proofOf } from './proof-fields';

/** Who works at a clinic. A Super Admin can give anybody a new password, and see the clinic as one of them does (docs 6.6). */
@Component({
  selector: 'rc-clinic-people',
  imports: [Alert, DatePipe, Dialog, Field, InputDirective, LoadState, Pager, ProofFields, ReactiveFormsModule, TableCards, TemporaryPasswordDialog, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="rc-card rc-stack" aria-labelledby="c-people"><h2 id="c-people">{{ 'platform.people.title' | t }}</h2>
      <rc-load-state [of]="people" />
      @if (people.hasValue()) {
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.people.title' | t"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'platform.people.person' | t }}</th><th scope="col">{{ 'platform.people.roles' | t }}</th><th scope="col">{{ 'platform.clinics.status' | t }}</th><th scope="col">{{ 'platform.people.last' | t }}</th>@if (api.isSuperAdmin()) {<th scope="col">{{ 'platform.action' | t }}</th>}</tr></thead>
          <tbody>@for (p of pages.rows(); track p.id) {<tr>
            <th scope="row">{{ p.fullName }}<br /><span class="rc-muted">{{ p.email }}</span></th><td>{{ p.roles.join(', ') }}</td>
            <td><span class="rc-badge">{{ label[p.status] | t }}</span>@if (p.online) {&ngsp;<span class="rc-badge rc-badge-success">{{ 'platform.people.online' | t }}</span>}@if (p.temporary) {<br /><span class="rc-muted">{{ 'auth.temporary.title' | t }}</span>}</td>
            <td>{{ p.lastSignInAt | date: 'd MMM y, HH:mm' }}</td>
            @if (api.isSuperAdmin()) {<td><div class="rc-row">@if (p.status !== 'disabled') {<button type="button" class="rc-btn" [attr.aria-label]="'platform.people.passwordFor' | t: { name: p.fullName }" (click)="ask(p, 'password')">{{ 'platform.people.password' | t }}</button>}
              @if (p.status === 'active' && clinic().status !== 'closed') {<button type="button" class="rc-btn" [attr.aria-label]="'platform.people.viewFor' | t: { name: p.fullName }" (click)="ask(p, 'view')">{{ 'platform.people.view' | t }}</button>}</div></td>}</tr>}</tbody></table></div><rc-pager [of]="pages" />
      }
    </section>
    <rc-dialog [heading]="(doing() === 'view' ? 'platform.people.viewFor' : 'platform.people.passwordFor') | t: { name: person()?.fullName ?? '' }">
      <form id="person-form" class="rc-stack" [formGroup]="form" (ngSubmit)="go()" novalidate>
        @if (doing() === 'view') {
          <rc-alert kind="info">{{ 'platform.people.viewText' | t }}</rc-alert>
          <div class="rc-fields"><rc-field [label]="'platform.field.reason' | t" [hint]="'platform.support.reasonHint' | t" [error]="state.error('reason')" [required]="true"><input rcInput formControlName="reason" autocomplete="off" /></rc-field>
            <rc-field [label]="'platform.support.time' | t"><select rcInput formControlName="minutes">@for (n of [30, 60, 120, 240]; track n) {<option [ngValue]="n">{{ 'platform.support.minutes' | t: { n } }}</option>}</select></rc-field></div>
        } @else {<p>{{ 'platform.people.passwordText' | t }}</p>}
        <rc-proof-fields [form]="$any(form)" [state]="state" />
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'platform.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="person-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ (doing() === 'view' ? 'platform.people.view' : 'platform.people.password') | t }}</button>
    </rc-dialog>
    <rc-temporary-password />
  `,
  styles: `p { margin: 0; }`,
})
export class ClinicPeople {
  readonly clinic = input.required<ClinicDetail>();
  protected readonly api = inject(PlatformApi);
  protected readonly label: Record<string, string> = PERSON_LABEL;
  protected readonly people = resource({ params: () => this.clinic().id, loader: ({ params }) => this.api.people(params) });
  protected readonly pages = listPages(() => (this.people.hasValue() ? this.people.value() : []));
  protected readonly person = signal<ClinicPerson | null>(null);
  protected readonly doing = signal<'password' | 'view'>('password');
  protected readonly dialog = viewChild.required(Dialog);
  private readonly temporary = viewChild.required(TemporaryPasswordDialog);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({ reason: ['', [Validators.required, Validators.minLength(10)]], minutes: [30], ...proofControls(this.fb) });
  protected readonly state = new FormState(this.form);

  protected ask(p: ClinicPerson, what: 'password' | 'view'): void {
    this.person.set(p);
    this.doing.set(what);
    this.form.reset();
    this.state.reset();
    if (what === 'view') this.form.controls.reason.enable();
    else this.form.controls.reason.disable(); // a disabled field is not checked
    this.dialog().open();
  }
  protected async go(): Promise<void> {
    const p = this.person(), { reason, minutes, ...proof } = this.form.getRawValue(), clinic = this.clinic().id;
    if (!p) return;
    if (this.doing() === 'password') {
      const made = await this.state.submit(() => this.api.personPassword(clinic, p.id, proofOf(proof)));
      if (!made) return;
      this.dialog().close();
      this.temporary().open(p, () => Promise.resolve(made), made);
    } else {
      const w = window.open('', '_blank'); // now, while the browser still sees the click
      if (w) w.opener = null;
      const answer = await this.state.submit(() => this.api.viewAs(clinic, p.id, { reason, minutes, ...proofOf(proof) }));
      if (!answer) return void w?.close();
      if (w) w.location.href = `/support#${answer.code}`;
      this.dialog().close();
    }
    this.form.reset();
    this.people.reload();
  }
}
