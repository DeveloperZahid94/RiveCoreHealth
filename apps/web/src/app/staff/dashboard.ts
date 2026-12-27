import { ChangeDetectionStrategy, Component, inject, resource, signal } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { AppointmentLine } from '@rivecore/contracts';
import { Alert, EmptyState, Icon, LoadState } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { STATUS } from './appointment-text';
import { BranchPicker } from './branch-picker';
import { BranchStore } from './branch.store';
import { onLiveChange } from './live';
import { SchedulingApi } from './scheduling-api';

/** The day at the front desk: how it goes, who comes next, what waits to be done. */
@Component({
  selector: 'rc-dashboard',
  imports: [Alert, BranchPicker, EmptyState, Icon, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <rc-branch-picker />
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      @let d = data.value();
      <ul class="figures">
        <li><a class="rc-card" routerLink="/appointments"><strong>{{ d.total }}</strong>{{ 'staff.today.appointments' | t }}</a></li>
        <li><a class="rc-card" routerLink="/appointments"><strong>{{ d.arrived }}</strong>{{ 'staff.today.arrived' | t }}</a></li>
        <li><a class="rc-card" routerLink="/appointments/queue"><strong>{{ d.waiting }}</strong>{{ 'staff.today.waiting' | t }}</a></li>
        <li><a class="rc-card" routerLink="/appointments"><strong>{{ d.unconfirmed }}</strong>{{ 'staff.today.unconfirmed' | t }}</a></li>
        <li><a class="rc-card" routerLink="/appointments"><strong>{{ d.noShow }}</strong>{{ 'staff.today.noShow' | t }}</a></li>
      </ul>
      @if (d.toRemind) {<rc-alert kind="info">{{ 'staff.today.toRemind' | t: { n: d.toRemind } }} <a routerLink="/appointments/reminders">{{ 'staff.today.openReminders' | t }}</a></rc-alert>}
      @if (d.recallsDue) {<rc-alert kind="info">{{ 'staff.today.recalls' | t: { n: d.recallsDue } }} <a routerLink="/appointments/recalls">{{ 'staff.today.openRecalls' | t }}</a></rc-alert>}
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      @if (d.next.length) {
        <section class="rc-card rc-stack" aria-labelledby="t-next">
          <h2 id="t-next">{{ 'staff.today.next' | t }}</h2>
          <ul class="next">
            @for (a of d.next; track a.id) {
              <li><strong>{{ a.from }}</strong><span class="who"><a routerLink="/appointments" [queryParams]="{ day: a.day, open: a.id }">{{ a.patient.fullName }}</a><br /><span class="rc-muted">{{ a.service }}, {{ a.practitioner }}</span></span>
                <span class="rc-badge" [class]="status[a.status].badge"><rc-icon [name]="status[a.status].icon" />{{ status[a.status].label | t }}</span>
                <button type="button" class="rc-btn" [disabled]="busy() === a.id" [attr.aria-label]="('staff.visit.checkIn' | t) + ': ' + a.patient.fullName" (click)="checkIn(a)">{{ 'staff.visit.checkIn' | t }}</button></li>
            }
          </ul>
        </section>
      } @else {
        <rc-empty-state icon="calendar" [heading]="(d.total ? 'staff.today.allDone' : 'staff.today.emptyTitle') | t" [text]="'staff.today.emptyText' | t"><a class="rc-btn rc-btn-primary" routerLink="/appointments/new"><rc-icon name="plus" />{{ 'staff.visit.book' | t }}</a></rc-empty-state>
      }
    }
  `,
  styles: `
    ul { margin: 0; padding: 0; list-style: none; }
    .figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); gap: var(--rc-space-3); }
    .figures a { display: grid; block-size: 100%; padding: var(--rc-space-4); color: var(--rc-text-muted); text-decoration: none; }
    .figures a:hover { border-color: var(--rc-brand); }
    .figures strong { color: var(--rc-text); font-size: var(--rc-text-2xl); line-height: 1.2; }
    .next li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-2) var(--rc-space-4); padding-block: var(--rc-space-2); }
    .next li + li { border-block-start: 1px solid var(--rc-border); }
    .who { flex: 1 1 12rem; }
    .who a { font-weight: 600; }
  `,
})
export class DashboardView {
  private readonly api = inject(SchedulingApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly branch = inject(BranchStore);
  protected readonly status = STATUS;
  protected readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.dashboard(params) });
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly busy = signal('');

  constructor() {
    onLiveChange(this.branch.id, ['appointment.changed', 'queue.changed'], () => this.data.reload());
  }
  protected async checkIn(a: AppointmentLine): Promise<void> {
    this.busy.set(a.id);
    const ticket = await this.state.submit(() => this.api.checkIn(a.id));
    this.busy.set('');
    if (ticket) this.toasts.success(this.i18n.t('staff.token.given', { n: ticket.number, name: ticket.patient.fullName }));
    this.data.reload();
  }
}
