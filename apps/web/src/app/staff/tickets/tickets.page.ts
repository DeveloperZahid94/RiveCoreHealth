import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TICKET_CATEGORIES, type TicketCategory } from '@rivecore/contracts';
import { Alert, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, serverPages, TranslatePipe } from '@rivecore/web-core';
import { AdministrationApi } from '../administration-api';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { onLiveChange } from '../live';
import { CATEGORY, STATUS } from './ticket-text';

/** Requests to RiveCoreHealth (docs 6.7): one's own, and all of the clinic for who manages it. */
@Component({
  selector: 'rc-tickets-page',
  imports: [Alert, DatePipe, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, Pager, ReactiveFormsModule, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.tickets.title' | t }}</h1><button type="button" class="rc-btn rc-btn-primary" (click)="ask()"><rc-icon name="plus" />{{ 'staff.tickets.new' | t }}</button></div>
    <div class="rc-stack">
      <p>{{ 'staff.tickets.text' | t }} <a routerLink="/help">{{ 'staff.nav.help' | t }}</a></p>
      <label class="rc-check"><input type="checkbox" [checked]="all()" (change)="all.set($any($event.target).checked)" />{{ 'staff.tickets.withSolved' | t }}</label>
      <rc-load-state [of]="list.data" />
      @if (list.data.hasValue()) {
        @if (list.rows().length) {
          <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.tickets.title' | t"><table class="rc-table">
            <thead><tr><th scope="col">{{ 'staff.tickets.subject' | t }}</th><th scope="col">{{ 'staff.tickets.about' | t }}</th><th scope="col">{{ 'staff.field.status' | t }}</th><th scope="col">{{ 'staff.tickets.by' | t }}</th><th scope="col">{{ 'staff.tickets.last' | t }}</th></tr></thead>
            <tbody>@for (x of list.rows(); track x.id) {<tr><th scope="row"><a [routerLink]="['/tickets', x.id]">{{ x.subject }}</a><br /><span class="rc-muted">T-{{ x.number }}</span></th>
              <td>{{ category[x.category] | t }}@if (x.urgent) {&ngsp;<span class="rc-badge rc-badge-danger">{{ 'staff.tickets.urgent' | t }}</span>}</td><td><span class="rc-badge" [class]="status[x.status].badge">{{ status[x.status].label | t }}</span></td><td>{{ x.by }}</td><td>{{ x.lastAt | date: 'd MMM y, HH:mm' }}</td></tr>}</tbody></table></div><rc-pager [of]="list" />
        } @else {<rc-empty-state icon="mail" [heading]="'staff.tickets.none' | t" [text]="'staff.tickets.noneText' | t" />}
      }
    </div>
    <rc-dialog [heading]="'staff.tickets.new' | t">
      <form id="ticket-form" class="rc-stack" [formGroup]="form" (ngSubmit)="send()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="rc-fields"><rc-field [label]="'staff.tickets.subject' | t" [error]="state.error('subject')" [required]="true"><input rcInput maxlength="120" formControlName="subject" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.tickets.about' | t"><select rcInput formControlName="category">@for (c of categories; track c) {<option [value]="c">{{ category[c] | t }}</option>}</select></rc-field></div>
        <rc-field [label]="'staff.tickets.what' | t" [hint]="'staff.tickets.whatHint' | t" [error]="state.error('body')" [required]="true"><textarea rcInput rows="5" maxlength="4000" formControlName="body"></textarea></rc-field>
        <label class="rc-check"><input type="checkbox" formControlName="urgent" />{{ 'staff.tickets.urgentText' | t }}</label>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="ticket-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.tickets.send' | t }}</button>
    </rc-dialog>
  `,
  styles: `p { margin: 0; }`,
})
export default class TicketsPage {
  private readonly api = inject(AdministrationApi);
  private readonly router = inject(Router);
  protected readonly store = inject(ClinicStore);
  protected readonly categories = TICKET_CATEGORIES;
  protected readonly category = CATEGORY;
  protected readonly status = STATUS;
  protected readonly all = signal(false);
  protected readonly list = serverPages({ params: () => ({ all: this.all() }), load: (p, at) => this.api.tickets(p.all, at.offset) });
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly form = inject(NonNullableFormBuilder).group({ subject: ['', [Validators.required, Validators.minLength(3)]], category: ['problem' as TicketCategory], body: ['', Validators.required], urgent: [false] });
  protected readonly state = new FormState(this.form);
  private key = crypto.randomUUID();

  constructor() {
    onLiveChange(inject(BranchStore).id, ['ticket.changed'], () => this.list.data.reload());
  }
  protected ask(): void {
    this.form.reset();
    this.state.reset();
    this.key = crypto.randomUUID();
    this.dialog().open();
  }
  protected async send(): Promise<void> {
    const made = await this.state.submit(() => this.api.addTicket(this.key, this.form.getRawValue()));
    if (!made) return;
    this.dialog().close();
    void this.router.navigate(['/tickets', made.id]);
  }
}
