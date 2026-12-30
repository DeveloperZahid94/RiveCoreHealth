import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, inject, input, resource } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { type AdminTicket, SUPPORT_TICKET_STATUSES, type SupportTicketStatus } from '@rivecore/contracts';
import { Alert, Field, Icon, InputDirective, LoadState, Messages } from '@rivecore/ui';
import { FormState, I18n, protectUnsaved, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi } from './platform-api';
import { CATEGORY, STATUS } from './ticket-text';

/** One request of a clinic: the conversation, notes among us, who does it and how far it is. */
@Component({
  selector: 'rc-platform-ticket-page',
  imports: [Alert, DatePipe, Field, Icon, InputDirective, LoadState, Messages, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="rc-btn rc-btn-quiet back" routerLink="/platform/tickets"><rc-icon name="back" />{{ 'platform.tickets.title' | t }}</a>
    <rc-load-state [of]="ticket" />
    @if (ticket.hasValue()) {
      @let k = ticket.value();
      <div class="rc-page-head"><h1 class="rc-page-title">{{ k.subject }}</h1><span class="rc-badge" [class]="status[k.status].badge">{{ status[k.status].label | t }}</span>@if (k.urgent) {<span class="rc-badge rc-badge-danger">{{ 'platform.tickets.urgent' | t }}</span>}</div>
      <div class="two">
        <div class="rc-stack">
          <rc-messages [messages]="k.messages" side="ours" />
          <form class="rc-card rc-stack" [formGroup]="answer" (ngSubmit)="send()" novalidate>
            @if (sending.summary()) {<rc-alert [requestId]="sending.requestId()">{{ sending.summary() }}</rc-alert>}
            <rc-field [label]="(answer.controls.note.value ? 'platform.tickets.noteText' : 'platform.tickets.answer') | t" [error]="sending.error('body')" [required]="true"><textarea rcInput rows="5" maxlength="4000" formControlName="body"></textarea></rc-field>
            <div class="rc-row">
              <label class="rc-check"><input type="checkbox" formControlName="note" />{{ 'platform.tickets.note' | t }}</label>
              @if (!answer.controls.note.value) {<label class="then">{{ 'platform.tickets.then' | t }} <select rcInput formControlName="status"><option value="waiting">{{ 'platform.tickets.waiting' | t }}</option><option value="working">{{ 'platform.tickets.working' | t }}</option><option value="solved">{{ 'platform.tickets.solved' | t }}</option></select></label>}
              <button class="rc-btn rc-btn-primary" [disabled]="sending.busy()" [attr.aria-busy]="sending.busy()">{{ (answer.controls.note.value ? 'platform.tickets.saveNote' : 'platform.tickets.send') | t }}</button>
            </div>
          </form>
        </div>
        <aside class="rc-stack">
          <section class="rc-card"><dl class="facts"><dt>{{ 'platform.audit.clinic' | t }}</dt><dd><a [routerLink]="['/platform/clinics', k.clinicId]">{{ k.clinic }}</a></dd><dt>{{ 'platform.tickets.by' | t }}</dt><dd>{{ k.by }}<br /><a [href]="'mailto:' + k.email">{{ k.email }}</a></dd>
            <dt>{{ 'platform.tickets.about' | t }}</dt><dd>T-{{ k.number }}, {{ category[k.category] | t }}</dd><dt>{{ 'platform.tickets.asked' | t }}</dt><dd>{{ k.createdAt | date: 'd MMM y, HH:mm' }}</dd></dl></section>
          <form class="rc-card rc-stack" [formGroup]="work" (ngSubmit)="save(k)" novalidate>
            @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
            <rc-field [label]="'platform.tickets.assignee' | t" [hint]="'platform.tickets.assigneeHint' | t"><select rcInput formControlName="assignedTo"><option value="">{{ 'platform.tickets.nobody' | t }}</option>@for (p of k.team; track p.id) {<option [value]="p.id">{{ p.name }}</option>}</select></rc-field>
            <rc-field [label]="'platform.clinics.status' | t"><select rcInput formControlName="status">@for (s of statuses; track s) {<option [value]="s">{{ status[s].label | t }}</option>}</select></rc-field>
            <label class="rc-check"><input type="checkbox" formControlName="urgent" />{{ 'platform.tickets.urgent' | t }}</label>
            <div><button class="rc-btn" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'platform.save' | t }}</button></div>
          </form>
        </aside>
      </div>
    }
  `,
  styles: `
    h1 { overflow-wrap: anywhere; } .rc-page-head { justify-content: start; } .back { margin-inline-start: calc(-1 * var(--rc-space-4)); } .two { display: grid; gap: var(--rc-space-6); align-items: start; } .two > * { min-inline-size: 0; }
    .facts { margin: 0; } dt { color: var(--rc-text-muted); font-size: var(--rc-text-sm); } dd { margin: 0 0 var(--rc-space-3); overflow-wrap: anywhere; } .then { display: flex; align-items: center; gap: var(--rc-space-2); } .then select { inline-size: auto; }
    @media (min-width: 1000px) { .two { grid-template-columns: minmax(0, 1fr) 20rem; } }
  `,
})
export default class PlatformTicketPage {
  readonly id = input.required<string>();
  private readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly statuses = SUPPORT_TICKET_STATUSES;
  protected readonly category = CATEGORY;
  protected readonly status = STATUS;
  protected readonly ticket = resource({ params: () => this.id(), loader: ({ params }) => this.api.ticket(params) });
  protected readonly answer = this.fb.group({ body: ['', Validators.required], note: [false], status: ['waiting' as 'working' | 'waiting' | 'solved'] });
  protected readonly sending = new FormState(this.answer);
  protected readonly work = this.fb.group({ assignedTo: [''], status: ['open' as SupportTicketStatus], urgent: [false] });
  protected readonly state = new FormState(this.work);

  constructor() {
    protectUnsaved(() => this.answer.dirty);
    effect(() => {
      if (!this.ticket.hasValue()) return;
      const { assignedTo, status, urgent } = this.ticket.value();
      this.work.reset({ assignedTo: assignedTo ?? '', status, urgent });
    });
  }
  protected async send(): Promise<void> {
    if ((await this.sending.submit(() => this.api.replyTicket(this.id(), this.answer.getRawValue()))) === undefined) return;
    this.answer.reset();
    this.ticket.reload();
  }
  protected async save(k: AdminTicket): Promise<void> {
    const v = this.work.getRawValue();
    if ((await this.state.submit(() => this.api.updateTicket(k.id, { ...v, version: k.version, assignedTo: v.assignedTo || null }))) === undefined) return;
    this.toasts.success(this.i18n.t('platform.saved'));
    this.ticket.reload();
  }
}
