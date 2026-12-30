import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import { FormBuilder, NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Alert, Field, Icon, InputDirective, LoadState, Messages } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { AdministrationApi } from '../administration-api';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { onLiveChange } from '../live';
import { CATEGORY, STATUS } from './ticket-text';

/** One request to RiveCoreHealth and its answers. */
@Component({
  selector: 'rc-ticket-page',
  imports: [Alert, Field, Icon, InputDirective, LoadState, Messages, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="rc-btn rc-btn-quiet back" routerLink="/tickets"><rc-icon name="back" />{{ 'staff.tickets.title' | t }}</a>
    <rc-load-state [of]="ticket" />
    @if (ticket.hasValue()) {
      @let k = ticket.value();
      <div class="rc-page-head"><h1 class="rc-page-title">{{ k.subject }}</h1><span class="rc-badge" [class]="status[k.status].badge">{{ status[k.status].label | t }}</span>@if (k.urgent) {<span class="rc-badge rc-badge-danger">{{ 'staff.tickets.urgent' | t }}</span>}</div>
      <div class="rc-stack">
        <p class="rc-muted">T-{{ k.number }} · {{ category[k.category] | t }}</p>
        <rc-messages [messages]="k.messages" side="theirs" />
        @if (!store.guestUntil()) {
          <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="send(false)" novalidate>
            @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
            <rc-field [label]="(k.status === 'solved' ? 'staff.tickets.again' : 'staff.tickets.reply') | t" [error]="state.error('body')"><textarea rcInput rows="4" maxlength="4000" formControlName="body"></textarea></rc-field>
            <div class="rc-row"><button class="rc-btn rc-btn-primary" [disabled]="state.busy() || !form.controls.body.value.trim()" [attr.aria-busy]="state.busy()">{{ 'staff.tickets.send' | t }}</button>
              @if (k.status !== 'solved') {<button type="button" class="rc-btn" [disabled]="state.busy()" (click)="send(true)"><rc-icon name="check" />{{ 'staff.tickets.itWorks' | t }}</button>}</div>
          </form>
        }
      </div>
    }
  `,
  styles: `h1 { overflow-wrap: anywhere; } .rc-page-head { justify-content: start; } p { margin: 0; } .back { margin-inline-start: calc(-1 * var(--rc-space-4)); }`,
})
export default class TicketPage {
  readonly id = input.required<string>();
  private readonly api = inject(AdministrationApi);
  protected readonly store = inject(ClinicStore);
  protected readonly category = CATEGORY;
  protected readonly status = STATUS;
  protected readonly ticket = resource({ params: () => this.id(), loader: ({ params }) => this.api.ticket(params) });
  protected readonly form = inject(NonNullableFormBuilder).group({ body: [''] });
  protected readonly state = new FormState(inject(FormBuilder).group({}));

  constructor() {
    protectUnsaved(() => this.form.dirty);
    onLiveChange(inject(BranchStore).id, ['ticket.changed'], () => this.ticket.reload());
  }
  protected async send(solved: boolean): Promise<void> {
    if ((await this.state.submit(() => this.api.replyTicket(this.id(), this.form.getRawValue().body, solved))) === undefined) return;
    this.form.reset();
    this.ticket.reload();
  }
}
