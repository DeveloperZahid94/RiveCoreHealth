import { ChangeDetectionStrategy, Component, computed, effect, type ElementRef, inject, input, resource, signal, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { AppointmentLine, Calendar } from '@rivecore/contracts';
import { addDays, fromMinutes, localDay, toMinutes, weekStart } from '@rivecore/domain';
import { Alert, Dialog, Icon, LoadState } from '@rivecore/ui';
import { ApiError, FormState, I18n, TranslatePipe } from '@rivecore/web-core';
import { DayPipe, dayText, OPEN, statusOf } from '../appointment-text';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { onLiveChange } from '../live';
import { SchedulingApi } from '../scheduling-api';
import { AppointmentPanel } from './appointment-panel';

type View = 'day' | 'week' | 'list';
/** Pixels for one minute: a visit of ten minutes is 24 high, the least that can be clicked (WCAG 2.5.8). */
const SCALE = 2.4;
interface Column {
  id: string;
  name: string;
  day: string;
  practitionerId: string;
  roomId: string | null;
}
interface Block {
  a: AppointmentLine;
  top: number;
  height: number;
  left: number;
  width: number;
}

/** Appointments that overlap stand side by side. */
export function place(list: readonly AppointmentLine[], start: number): Block[] {
  const blocks: Block[] = [];
  let group: { a: AppointmentLine; lane: number }[] = [], end = -1;
  const close = () => {
    const lanes = Math.max(...group.map((g) => g.lane)) + 1;
    for (const { a, lane } of group) {
      const from = toMinutes(a.from);
      blocks.push({ a, top: (from - start) * SCALE, height: a.durationMin * SCALE, left: (lane * 100) / lanes, width: 100 / lanes });
    }
    group = [];
  };
  for (const a of [...list].sort((x, y) => x.from.localeCompare(y.from))) {
    const from = toMinutes(a.from);
    if (group.length && from >= end) close();
    const taken = group.filter((g) => toMinutes(g.a.from) + g.a.durationMin > from).map((g) => g.lane);
    let lane = 0;
    while (taken.includes(lane)) lane++;
    end = Math.max(group.length ? end : 0, from + a.durationMin);
    group.push({ a, lane });
  }
  if (group.length) close();
  return blocks;
}

@Component({
  selector: 'rc-calendar-page',
  imports: [Alert, AppointmentPanel, DayPipe, Dialog, Icon, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './calendar.page.html',
  styleUrl: './calendar.page.scss',
})
export default class CalendarPage {
  // The address says what is shown, so Back and Reload work.
  readonly day = input<string>();
  readonly view = input<View>();
  readonly by = input<'room'>();
  readonly person = input('');
  readonly open = input<string>();
  private readonly api = inject(SchedulingApi);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  private readonly notices = injectSaved();
  protected readonly branch = inject(BranchStore);
  protected readonly store = inject(ClinicStore);
  protected readonly statusOf = statusOf;
  protected readonly views: { id: View; label: string }[] = [{ id: 'day', label: 'staff.calendar.day' }, { id: 'week', label: 'staff.calendar.week' }, { id: 'list', label: 'staff.calendar.list' }];
  /** On a phone the day is a list (docs 7.10). */
  private readonly narrow = matchMedia('(max-width: 600px)').matches;
  protected readonly shown = computed<View>(() => this.view() ?? (this.narrow ? 'list' : 'day'));
  protected readonly today = computed(() => localDay(new Date(), this.branch.branch()?.timezone ?? 'UTC'));
  protected readonly date = computed(() => (/^\d{4}-\d{2}-\d{2}$/.test(this.day() ?? '') ? (this.day() as string) : this.today()));
  private readonly from = computed(() => (this.shown() === 'week' ? weekStart(this.date()) : this.date()));

  protected readonly data = resource({
    params: () => { const branch = this.branch.id(); return branch ? { branch, from: this.from(), days: this.shown() === 'week' ? 7 : 1 } : undefined; },
    loader: ({ params }) => this.api.calendar(params.branch, params.from, params.days),
  });
  protected readonly calendar = computed(() => (this.data.hasValue() ? this.data.value() : null));
  /** Whose week: the one asked for, me, or the first. */
  protected readonly whose = computed(() => {
    const c = this.calendar();
    return c?.practitioners.find((p) => p.id === (this.person() || c.me)) ?? c?.practitioners[0];
  });
  protected readonly columns = computed<Column[]>(() => {
    const c = this.calendar(), p = this.whose();
    if (!c) return [];
    if (this.shown() === 'week') return p ? Array.from({ length: 7 }, (_, i) => addDays(this.from(), i)).map((day) => ({ id: day, name: dayText(day).replace(/ \d{4}$/, ''), day, practitionerId: p.id, roomId: null })) : [];
    if (this.by() === 'room') return c.rooms.map((r) => ({ id: r.id, name: r.name, day: this.from(), practitionerId: '', roomId: r.id }));
    return c.practitioners.map((x) => ({ id: x.id, name: x.name, day: this.from(), practitionerId: x.id, roomId: null }));
  });
  private inColumn = (col: Column) => (x: { day: string; practitionerId: string; roomId: string | null }) => x.day === col.day && (col.roomId ? x.roomId === col.roomId : x.practitionerId === col.practitionerId);
  /** Cancelled ones are in the list, not in the way. */
  private readonly visible = computed(() => this.calendar()?.appointments.filter((a) => a.status !== 'cancelled') ?? []);
  /** From the first to the last hour anybody works or has an appointment. */
  protected readonly range = computed(() => {
    const all = [...(this.calendar()?.working ?? []), ...this.visible()];
    const start = Math.min(...all.map((x) => toMinutes(x.from)), 9 * 60), end = Math.max(...all.map((x) => toMinutes(x.to) || 1440), 17 * 60);
    return { start: Math.floor(start / 60) * 60, end: Math.ceil(end / 60) * 60 };
  });
  protected readonly hours = computed(() => Array.from({ length: (this.range().end - this.range().start) / 60 }, (_, i) => ({ text: fromMinutes(this.range().start + i * 60), top: i * 60 * SCALE })));
  protected readonly height = computed(() => (this.range().end - this.range().start) * SCALE);
  protected readonly grid = computed(() => this.columns().map((col) => ({
    col,
    blocks: place(this.visible().filter(this.inColumn(col)), this.range().start),
    working: (this.calendar()?.working ?? []).filter(this.inColumn(col)).map((w) => ({ top: (toMinutes(w.from) - this.range().start) * SCALE, height: (toMinutes(w.to) - toMinutes(w.from)) * SCALE })),
    now: col.day === this.calendar()?.today ? (toMinutes(this.calendar()?.now ?? '00:00') - this.range().start) * SCALE : -1,
  })));
  protected readonly step = computed(() => (this.calendar()?.slotMinutes ?? 15) * SCALE);

  private readonly panel = viewChild(AppointmentPanel);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  constructor() {
    // Begin an hour before now, or before the first working hour; reloading does not jump.
    let last = '';
    effect(() => {
      const el = this.scroller()?.nativeElement, now = Math.max(...this.grid().map((g) => g.now), -1);
      const first = Math.min(...this.grid().flatMap((g) => [...g.working, ...g.blocks].map((x) => x.top)), this.height()), key = this.shown() + this.from();
      if (!el || !this.grid().length || key === last) return;
      last = key;
      el.scrollTop = (now > 0 && now < this.height() ? now : first) - 60 * SCALE;
    });
    onLiveChange(this.branch.id, ['appointment.changed', 'queue.changed', 'schedule.changed'], () => {
      this.data.reload();
      this.panel()?.refresh();
    });
  }
  protected show(change: { day?: string | null; view?: View | null; by?: 'room' | null; person?: string | null; open?: string | null }): void {
    void this.router.navigate([], { queryParams: change, queryParamsHandling: 'merge' });
  }
  protected move = (days: number) => this.show({ day: addDays(this.date(), this.shown() === 'week' ? days * 7 : days) });

  // ---- Mouse: click a free place to book, drag an appointment to another. By keyboard: the
  // buttons "Book" and, in the panel, "Move".
  private at(e: MouseEvent, offset = 0): string {
    const y = e.clientY - (e.currentTarget as HTMLElement).getBoundingClientRect().top - offset, step = this.calendar()?.slotMinutes ?? 15;
    // The nearest step when dragging, the step under the mouse when clicking.
    const steps = offset ? Math.round(y / SCALE / step) : Math.floor(y / SCALE / step);
    return fromMinutes(Math.min(Math.max(this.range().start + steps * step, 0), 1435));
  }
  protected book(e: MouseEvent, col: Column): void {
    if (e.target !== e.currentTarget || col.day < this.today()) return;
    void this.router.navigate(['/appointments/new'], { queryParams: { day: col.day, time: this.at(e), ...(col.practitionerId ? { practitioner: col.practitionerId } : {}) } });
  }
  protected mayMove = (a: AppointmentLine) => OPEN.includes(a.status);
  private dragged: { a: AppointmentLine; offset: number } | null = null;
  protected drag(e: DragEvent, a: AppointmentLine): void {
    this.dragged = { a, offset: Math.max(e.offsetY, 1) };
    e.dataTransfer?.setData('text/plain', ''); // Firefox needs something; never a name
  }
  protected over(e: DragEvent): void {
    if (this.dragged) e.preventDefault();
  }
  protected readonly moving = signal<{ a: AppointmentLine; to: { day: string; time: string; practitionerId?: string; roomId?: string }; text: string } | null>(null);
  protected readonly moveState = new FormState(inject(FormBuilder).group({}));
  protected readonly clash = signal(false);
  private readonly dialog = viewChild.required(Dialog);
  protected drop(e: DragEvent, col: Column): void {
    e.preventDefault();
    const d = this.dragged;
    this.dragged = null;
    if (!d) return;
    const time = this.at(e, d.offset), same = col.roomId ? d.a.roomId === col.roomId : d.a.practitionerId === col.practitionerId;
    if (same && time === d.a.from && col.day === d.a.day) return;
    const who = col.roomId ? { roomId: col.roomId } : same ? {} : { practitionerId: col.practitionerId };
    const name = col.roomId || this.shown() === 'day' ? col.name : (this.whose()?.name ?? '');
    this.moving.set({ a: d.a, to: { day: col.day, time, ...who }, text: this.i18n.t('staff.calendar.moveText', { name: d.a.patient.fullName, when: this.i18n.t('staff.slots.chosen', { day: dayText(col.day), time, name }) }) });
    this.clash.set(false);
    this.moveState.reset();
    this.dialog().open();
  }
  protected async confirmMove(overbook: boolean): Promise<void> {
    const m = this.moving();
    if (!m) return;
    const saved = await this.moveState.submit(() => this.api.change(m.a.id, { version: m.a.version, ...m.to, overbook }).catch((e) => {
      this.clash.set(e instanceof ApiError && ['slot_taken', 'outside_hours'].includes(e.code) && this.store.can('appointment.overbook'));
      throw e;
    }));
    if (!saved) return;
    this.dialog().close();
    this.notices.saved();
    this.data.reload();
    this.panel()?.refresh();
  }
  protected label = (a: Calendar['appointments'][number]) => `${a.from} ${a.patient.fullName}, ${a.service}, ${this.i18n.t(statusOf(a).label)}`;
}
