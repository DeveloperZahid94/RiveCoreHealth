import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, type ElementRef, inject, input, output, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { Appointment, Ticket, TrailKind } from '@rivecore/contracts';
import { Alert, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { ApiError, FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { DayPipe, OPEN, statusOf } from '../appointment-text';
import { BranchStore } from '../branch.store';
import { PrepareDialog } from '../clinical/prepare-dialog';
import { ClinicalApi } from '../clinical-api';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { PortalDeskApi } from '../portal-api';
import { SchedulingApi } from '../scheduling-api';
import { type Choice, SlotPicker } from './slot-picker';

const TRAIL: Record<TrailKind, string> = {
  booked: 'staff.trail.booked', moved: 'staff.trail.moved', changed: 'staff.trail.changed', confirmed: 'staff.trail.confirmed', cancelled: 'staff.trail.cancelled', no_show: 'staff.trail.noShow', checked_in: 'staff.trail.checkedIn',
  requested: 'staff.trail.requested', approved: 'staff.trail.approved', check_in_undone: 'staff.trail.checkInUndone', started: 'staff.trail.started', completed: 'staff.trail.completed', left: 'staff.trail.left', no_answer: 'staff.trail.noAnswer',
};
const VIA = { staff: '', link: 'staff.trail.viaLink', portal: 'staff.trail.viaPortal', system: 'staff.trail.viaSystem' } as const;

/** One appointment beside the calendar, with what can be done now. */
@Component({
  selector: 'rc-appointment-panel',
  imports: [Alert, DatePipe, DayPipe, Field, Icon, InputDirective, LoadState, PrepareDialog, ReactiveFormsModule, RouterLink, SlotPicker, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-card rc-stack', role: 'region', '[attr.aria-label]': 'heading()', '(keydown.escape)': 'closed.emit()' },
  templateUrl: './appointment-panel.html',
  styles: `
    .head { display: flex; align-items: start; justify-content: space-between; gap: var(--rc-space-2); }
    .head h2 { overflow-wrap: anywhere; outline: none; }
    .head .rc-btn { margin: calc(-1 * var(--rc-space-2)); }
    summary { min-block-size: var(--rc-target); padding-block: var(--rc-space-3); font-weight: 600; cursor: pointer; }
    ol { display: grid; gap: var(--rc-space-2); margin: 0; padding: 0; list-style: none; font-size: var(--rc-text-sm); }
  `,
})
export class AppointmentPanel {
  readonly id = input.required<string>();
  readonly today = input.required<string>();
  readonly people = input.required<readonly { id: string; name: string; active: boolean; serviceIds: string[] }[]>();
  readonly closed = output();
  readonly changed = output();
  private readonly api = inject(SchedulingApi);
  private readonly clinical = inject(ClinicalApi);
  private readonly portal = inject(PortalDeskApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly notices = injectSaved();
  private readonly branch = inject(BranchStore);
  protected readonly store = inject(ClinicStore);
  protected readonly heading = () => this.i18n.t('staff.visit.title');
  protected readonly statusOf = statusOf;
  protected readonly trail = TRAIL;
  protected readonly via = VIA;
  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.appointment(params) });
  protected readonly mode = signal<'view' | 'move' | 'cancel' | 'note'>('view');
  protected readonly open = (a: Appointment) => OPEN.includes(a.status);
  protected readonly mayCheckIn = (a: Appointment) => a.day === this.today() && (this.open(a) || a.status === 'no_show');
  protected readonly mayNoShow = (a: Appointment) => this.open(a) && Date.parse(a.startsAt) <= Date.now();
  protected readonly offering = (a: Appointment) => this.people().filter((p) => p.active && p.serviceIds.includes(a.serviceId));

  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({ reason: ['', Validators.required], following: [false] });
  protected readonly noteForm = this.fb.group({ note: [''], durationMin: [30, [Validators.required, Validators.min(5), Validators.max(480)]] });
  protected readonly state = new FormState(this.form);
  protected readonly noteState = new FormState(this.noteForm);
  protected readonly action = new FormState(this.fb.group({}));
  protected readonly choice = signal<Choice | null>(null);
  protected readonly clash = signal(false);
  private readonly picker = viewChild(SlotPicker);
  private readonly title = viewChild<ElementRef<HTMLElement>>('title');
  private focused = '';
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
    effect(() => {
      this.id();
      this.mode.set('view');
    });
    // Whoever opened it with the keyboard or a screen reader is taken here, once.
    effect(() => {
      const el = this.title()?.nativeElement;
      if (el && this.focused !== this.id()) {
        this.focused = this.id();
        el.focus();
      }
    });
    // Opened from another page: show its branch.
    effect(() => {
      const at = this.data.hasValue() ? this.data.value().branchId : undefined;
      if (at && at !== this.branch.id()) this.branch.choose(at);
    });
  }
  /** Something changed elsewhere. What is being typed stays. */
  refresh(): void {
    this.data.reload();
  }
  protected start(mode: 'move' | 'cancel' | 'note', a: Appointment): void {
    this.choice.set(null);
    this.clash.set(false);
    [this.state, this.noteState, this.action].forEach((s) => s.reset());
    this.form.reset();
    this.noteForm.reset({ note: a.note ?? '', durationMin: a.durationMin });
    this.mode.set(mode);
  }
  private finish(): void {
    this.mode.set('view');
    this.data.reload();
    this.changed.emit();
  }
  /** One click, one change. */
  protected async do(work: () => Promise<unknown>): Promise<void> {
    if ((await this.action.submit(work)) === undefined) return void this.data.reload();
    this.notices.saved();
    this.finish();
  }
  protected openVisit = (a: Appointment) => this.action.submit(() => this.clinical.open({ patientId: a.patient.id, branchId: a.branchId }));
  protected approve = (a: Appointment) => this.do(() => this.portal.approve(a.id));
  protected confirm = (a: Appointment) => this.do(() => this.api.confirm(a.id));
  protected noShow = (a: Appointment) => this.do(() => this.api.noShow(a.id));
  protected async checkIn(a: Appointment): Promise<void> {
    const ticket = await this.action.submit(() => this.api.checkIn(a.id));
    if (!ticket) return void this.data.reload();
    this.toasts.success(this.i18n.t('staff.token.given', { n: ticket.number, name: ticket.patient.fullName }));
    this.finish();
    if (this.store.asksOnArrival(ticket)) this.arrived.set(ticket);
  }
  protected async cancel(a: Appointment): Promise<void> {
    const { reason, following } = this.form.getRawValue();
    if (!(await this.state.submit(() => this.api.cancel(a.id, reason, following)))) return;
    this.notices.saved();
    this.finish();
  }
  protected async saveNote(a: Appointment): Promise<void> {
    const { note, durationMin } = this.noteForm.getRawValue();
    if (!(await this.noteState.submit(() => this.api.change(a.id, { version: a.version, note, ...(durationMin === a.durationMin ? {} : { durationMin }) })))) return;
    this.notices.saved();
    this.finish();
  }
  protected async move(a: Appointment, overbook: boolean): Promise<void> {
    const c = this.choice();
    if (!c?.time) return;
    const { practitionerId, ...to } = c;
    const saved = await this.action.submit(() => this.api.change(a.id, { version: a.version, ...to, ...(practitionerId === a.practitionerId ? {} : { practitionerId }), overbook }).catch((e) => {
      this.clash.set(e instanceof ApiError && ['slot_taken', 'outside_hours'].includes(e.code) && this.store.can('appointment.overbook'));
      this.picker()?.reload();
      throw e;
    }));
    if (!saved) return;
    this.notices.saved();
    this.finish();
  }
  protected readonly movedTo = computed(() => { const c = this.choice(); return c?.time ? this.picker()?.text(c) : ''; });
}
