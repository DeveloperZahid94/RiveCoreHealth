import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, inject, linkedSignal, resource, signal, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { QueueAction, Ticket } from '@rivecore/contracts';
import { Alert, Icon, LoadState } from '@rivecore/ui';
import { FormState, I18n, TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from '../clinic.store';
import { ClinicalApi } from '../clinical-api';
import { PrepareDialog } from '../clinical/prepare-dialog';
import { BranchStore } from '../branch.store';
import { onLiveChange } from '../live';
import { SchedulingApi } from '../scheduling-api';
import { ScreenLink } from './screen-link';

interface Step {
  action: QueueAction;
  label: string;
}
const CALL: Step = { action: 'call', label: 'staff.queue.call' }, START: Step = { action: 'start', label: 'staff.queue.start' }, SKIP: Step = { action: 'skip', label: 'staff.queue.skip' };
const LEAVE: Step = { action: 'leave', label: 'staff.queue.leave' }, UNDO: Step = { action: 'undo', label: 'staff.queue.undo' };
/** The first one is the usual next step. */
const STEPS: Record<Ticket['status'], Step[]> = {
  waiting: [CALL, START, LEAVE, UNDO], called: [START, { ...CALL, label: 'staff.queue.callAgain' }, SKIP, LEAVE], skipped: [{ action: 'return', label: 'staff.queue.return' }, LEAVE],
  in_consultation: [{ action: 'done', label: 'staff.queue.done' }], done: [], left: [],
};

/** Who is here today, on every screen at once. */
@Component({
  selector: 'rc-queue-page',
  imports: [Alert, Icon, LoadState, PrepareDialog, RouterLink, ScreenLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head">
      <h1 class="rc-page-title">{{ 'staff.queue.title' | t }}</h1>
      <div class="rc-row">@if (branch.id(); as b) {<rc-screen-link [branchId]="b" />}<a class="rc-btn" routerLink="/appointments/walk-in"><rc-icon name="plus" />{{ 'staff.new.walkIn' | t }}</a></div>
    </div>
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      @let q = data.value();
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      <div class="rc-row next">
        <label>{{ 'staff.queue.as' | t }} <select class="rc-input" (change)="who.set($any($event.target).value)">@for (p of q.practitioners; track p.id) {<option [value]="p.id" [selected]="p.id === who()">{{ p.name }}</option>}</select></label>
        <button type="button" class="rc-btn rc-btn-primary" [disabled]="!who() || state.busy()" (click)="next()">{{ 'staff.queue.next' | t }}</button>
        <p role="status">{{ told() }}</p>
      </div>
      <div class="board">
        @for (c of columns(); track c.label) {
          <section [attr.aria-label]="c.label | t">
            <h2>{{ c.label | t }} <span class="rc-badge">{{ c.tickets.length }}</span></h2>
            <ul>
              @for (x of c.tickets; track x.id) {
                <li class="rc-card">
                  <div class="top"><span class="number">{{ x.number }}</span><div><strong>{{ x.patient.fullName }}</strong><br /><span class="rc-muted">{{ x.practitioner ?? ('staff.book.anyone' | t) }}@if (x.room) {, {{ x.room }}}</span></div></div>
                  <p class="rc-muted">@if (x.appointmentAt) {{{ 'staff.queue.appointment' | t: { time: x.appointmentAt } }}} @else {{{ 'staff.queue.walkIn' | t }}}@if (x.service) {, {{ x.service }}}@if (!x.endedAt) {, {{ waited(x) }}}</p>
                  @if (x.note) {<p>{{ x.note }}</p>}
                  @if (x.measured) {<span class="rc-badge rc-badge-success"><rc-icon name="check" />{{ 'staff.queue.measured' | t }}</span>}
                  @if (x.status === 'skipped') {<span class="rc-badge rc-badge-warning"><rc-icon name="alert" />{{ 'staff.queue.skipped' | t }}</span>}
                  @if (x.status === 'left') {<span class="rc-badge">{{ 'staff.queue.left' | t }}</span>}
                  <div class="rc-row">
                    @if (x.visitId && store.reads()) {<a class="rc-btn" [routerLink]="['/visits', x.visitId]" [attr.aria-label]="('staff.consult.open' | t) + ': ' + x.patient.fullName">{{ 'staff.consult.open' | t }}</a>}
                    @if (store.prepares() && !x.endedAt && !x.patient.restricted) {<button type="button" class="rc-btn" [class.rc-btn-primary]="!x.measured && !store.treats()" [attr.aria-label]="('staff.prepare.add' | t) + ': ' + x.patient.fullName" (click)="prepare().open(x)">{{ 'staff.prepare.add' | t }}</button>}
                    @for (s of steps[x.status]; track s.action; let first = $first) {<button type="button" class="rc-btn" [class.rc-btn-quiet]="!first" [disabled]="state.busy()" [attr.aria-label]="(label(s) | t) + ': ' + x.patient.fullName" (click)="act(x, s.action)">{{ label(s) | t }}</button>}
                  </div>
                </li>
              } @empty {<li class="rc-muted">{{ 'staff.queue.nobody' | t }}</li>}
            </ul>
          </section>
        }
      </div>
    }
    <rc-prepare-dialog (saved)="data.reload()" />
  `,
  styles: `
    .next { margin-block-end: var(--rc-space-4); }
    label { display: flex; align-items: center; gap: var(--rc-space-2); font-weight: 600; }
    select { inline-size: auto; }
    .board { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: var(--rc-space-4); align-items: start; }
    section { padding: var(--rc-space-3); border-radius: var(--rc-radius-card); background: var(--rc-surface-sunken); }
    h2 { margin-block-end: var(--rc-space-3); font-size: var(--rc-text-md); }
    h2 .rc-badge { background: var(--rc-surface-raised); }
    ul { display: grid; gap: var(--rc-space-3); margin: 0; padding: 0; list-style: none; }
    .rc-card { display: grid; gap: var(--rc-space-2); padding: var(--rc-space-3); }
    .top { display: flex; gap: var(--rc-space-3); overflow-wrap: anywhere; }
    .number { min-inline-size: 2.5rem; color: var(--rc-brand-strong); font-size: var(--rc-text-2xl); font-weight: 700; line-height: 1.1; }
    li .rc-row { gap: var(--rc-space-1); }
    li .rc-btn { padding-inline: var(--rc-space-3); }
  `,
})
export default class QueuePage {
  private readonly api = inject(SchedulingApi);
  private readonly i18n = inject(I18n);
  protected readonly branch = inject(BranchStore);
  protected readonly store = inject(ClinicStore);
  private readonly clinical = inject(ClinicalApi);
  protected readonly prepare = viewChild.required(PrepareDialog);
  /** The desk sends a patient in; only who treats starts a visit. */
  protected label = (s: Step) => (this.store.treats() ? s.label : s.action === 'start' ? 'staff.queue.sendIn' : s.action === 'done' ? 'staff.queue.out' : s.label);
  protected readonly steps = STEPS;
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.queue(params) });
  private readonly people = computed(() => (this.data.hasValue() ? { me: this.data.value().me, all: this.data.value().practitioners } : null));
  /** Whose next patient: mine, or the one chosen before. */
  protected readonly who = linkedSignal<{ me: string | null; all: { id: string }[] } | null, string>({
    source: this.people,
    computation: (p, before) => (p?.all.some((x) => x.id === before?.value) ? before?.value : p?.all.find((x) => x.id === p.me)?.id ?? p?.all[0]?.id) ?? '',
  });
  protected readonly told = signal('');
  private readonly clock = signal(Date.now());
  protected readonly columns = computed(() => {
    const all = this.data.hasValue() ? this.data.value().tickets : [];
    const of = (...s: Ticket['status'][]) => all.filter((t) => s.includes(t.status));
    return [
      { label: 'staff.queue.waiting', tickets: of('waiting', 'skipped') }, { label: 'staff.queue.called', tickets: of('called') },
      { label: 'staff.queue.inside', tickets: of('in_consultation') }, { label: 'staff.queue.finished', tickets: of('done', 'left').reverse() },
    ];
  });

  constructor() {
    // Straight from the walk-in page: the patient is still at the desk.
    const arrived = (history.state as { arrived?: Ticket } | null)?.arrived;
    if (arrived) {
      history.replaceState({ ...history.state, arrived: undefined }, '');
      afterNextRender(() => this.prepare().open(arrived, true));
    }
    onLiveChange(this.branch.id, ['queue.changed', 'visit.changed'], () => this.data.reload());
    const timer = setInterval(() => this.clock.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
  private mine = (t: Ticket) => { const me = this.people()?.me; return !!me && (t.practitionerId ?? this.who()) === me; };
  protected waited = (t: Ticket) => this.i18n.t('staff.queue.minutes', { n: Math.max(0, Math.floor((this.clock() - Date.parse(t.startedAt ?? t.arrivedAt)) / 60_000)) });
  protected async next(): Promise<void> {
    const branch = this.branch.id();
    if (!branch) return;
    let ticket: Ticket | null = null;
    const done = await this.state.submit(async () => { ticket = await this.api.callNext(branch, this.who()); return true; });
    if (done) this.told.set(ticket ? this.i18n.t('staff.queue.nowCalled', { n: (ticket as Ticket).number, name: (ticket as Ticket).patient.fullName }) : this.i18n.t('staff.queue.noOne'));
    this.data.reload();
  }
  protected async act(t: Ticket, action: QueueAction): Promise<void> {
    // Nobody was chosen for this patient: whoever is chosen above takes them.
    const taker = !t.practitionerId && (action === 'call' || action === 'start') ? this.who() || null : null;
    // Whoever writes visits starts one: the same click opens it.
    if (action === 'start' && this.store.treats() && this.mine(t)) {
      if (await this.state.submit(() => this.clinical.open({ ticketId: t.id }))) return;
      return void this.data.reload();
    }
    await this.state.submit(() => this.api.move(t.id, action, taker));
    this.told.set('');
    this.data.reload();
  }
}
