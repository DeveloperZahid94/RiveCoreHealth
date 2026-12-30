import { ChangeDetectionStrategy, Component, effect, inject, resource, signal, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { AppointmentLine, Ticket } from '@rivecore/contracts';
import { Alert, Avatar, EmptyState, Icon, LoadState, Stat } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { statusOf } from './appointment-text';
import { BranchStore } from './branch.store';
import { PrepareDialog } from './clinical/prepare-dialog';
import { ClinicStore } from './clinic.store';
import { onLiveChange } from './live';
import { SchedulingApi } from './scheduling-api';
import { TodoList } from './todo-list';

/** The day at the front desk: how it goes, who comes next, what waits to be done. */
@Component({
  selector: 'rc-dashboard',
  imports: [Alert, Avatar, EmptyState, Icon, LoadState, PrepareDialog, RouterLink, Stat, TodoList, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      @let d = data.value();
      <ul class="rc-stats">
        <li><rc-stat icon="calendar" tone="brand" link="/appointments" [value]="d.total" [label]="'staff.today.appointments' | t" /></li>
        <li><rc-stat icon="check" tone="success" link="/appointments" [value]="d.arrived" [label]="'staff.today.arrived' | t" /></li>
        <li><rc-stat icon="clock" tone="info" link="/appointments/queue" [value]="d.waiting" [label]="'staff.today.waiting' | t" /></li>
        <li><rc-stat icon="phone" [tone]="d.unconfirmed ? 'warning' : 'plain'" link="/appointments" [value]="d.unconfirmed" [label]="'staff.today.unconfirmed' | t" /></li>
        <li><rc-stat icon="close" [tone]="d.noShow ? 'danger' : 'plain'" link="/appointments" [value]="d.noShow" [label]="'staff.today.noShow' | t" /></li>
      </ul>
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      <div class="rc-split"><div>
      @if (d.next.length) {
        <section class="rc-card rc-stack" aria-labelledby="t-next">
          <div class="rc-card-head"><h2 id="t-next">{{ 'staff.today.next' | t }}</h2><a class="rc-btn rc-btn-primary" routerLink="/appointments/new"><rc-icon name="plus" />{{ 'staff.visit.book' | t }}</a></div>
          <ul class="next">
            @for (a of d.next; track a.id) {
              <li><strong class="time">{{ a.from }}</strong><rc-avatar [name]="a.patient.fullName" /><span class="who"><a routerLink="/appointments" [queryParams]="{ day: a.day, open: a.id }">{{ a.patient.fullName }}</a><br /><span class="rc-muted">{{ a.service }}, {{ a.practitioner }}</span></span>
                <span class="rc-badge" [class]="statusOf(a).badge"><rc-icon [name]="statusOf(a).icon" />{{ statusOf(a).label | t }}</span>
                <button type="button" class="rc-btn" [disabled]="busy() === a.id" [attr.aria-label]="('staff.visit.checkIn' | t) + ': ' + a.patient.fullName" (click)="checkIn(a)">{{ 'staff.visit.checkIn' | t }}</button></li>
            }
          </ul>
        </section>
      } @else {
        <rc-empty-state icon="calendar" [heading]="(d.total ? 'staff.today.allDone' : 'staff.today.emptyTitle') | t" [text]="'staff.today.emptyText' | t"><a class="rc-btn rc-btn-primary" routerLink="/appointments/new"><rc-icon name="plus" />{{ 'staff.visit.book' | t }}</a></rc-empty-state>
      }
      </div><rc-todo-list [remind]="d.toRemind" [recalls]="d.recallsDue" /></div>
    }
    @defer (when arrived()) {<rc-prepare-dialog #prepare />}
  `,
  styles: `
    ul { margin: 0; padding: 0; list-style: none; }
    .rc-split:not(:has(rc-todo-list section)) { grid-template-columns: minmax(0, 1fr); }
    .next li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-2) var(--rc-space-4); padding-block: var(--rc-space-2); }
    .next li + li { border-block-start: 1px solid var(--rc-border); }
    .time { inline-size: 3rem; }
    .who { flex: 1 1 10rem; }
    .who a { color: var(--rc-text); font-weight: 600; text-decoration: none; } .who a:hover { text-decoration: underline; }
    @media (max-width: 600px) { .next rc-avatar { display: none; } .next .rc-badge { margin-inline-start: calc(3rem + var(--rc-space-4)); } .next .rc-btn { margin-inline-start: auto; } }
  `,
})
export class DashboardView {
  private readonly api = inject(SchedulingApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly branch = inject(BranchStore);
  private readonly store = inject(ClinicStore);
  protected readonly statusOf = statusOf;
  protected readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.dashboard(params) });
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly busy = signal('');
  /** Checked in just now: asked and measured while the patient is still at the desk. */
  protected readonly arrived = signal<Ticket | null>(null);
  private readonly prepare = viewChild<PrepareDialog>('prepare');

  constructor() {
    effect(() => {
      const ticket = this.arrived(), dialog = this.prepare();
      if (!ticket || !dialog) return;
      this.arrived.set(null);
      dialog.open(ticket, true);
    });
    onLiveChange(this.branch.id, ['appointment.changed', 'queue.changed'], () => this.data.reload());
  }
  protected async checkIn(a: AppointmentLine): Promise<void> {
    this.busy.set(a.id);
    const ticket = await this.state.submit(() => this.api.checkIn(a.id));
    this.busy.set('');
    if (ticket) this.toasts.success(this.i18n.t('staff.token.given', { n: ticket.number, name: ticket.patient.fullName }));
    this.data.reload();
    if (ticket && this.store.asksOnArrival(ticket)) this.arrived.set(ticket);
  }
}
