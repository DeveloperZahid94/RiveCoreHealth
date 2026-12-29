import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, resource, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Alert, DAY_LABEL, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, type Period, TableCards, validWeek, WeekHours } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe, UpdateService } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { injectNotices, orNull, refill } from './shared';

/** A person's normal week in one branch, and the days that differ. The address says whose week is shown. */
@Component({
  selector: 'rc-schedules-page',
  imports: [Alert, DatePipe, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, RouterLink, TableCards, TranslatePipe, WeekHours],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './schedules.page.html',
  styles: `:host { display: block; max-inline-size: 60rem; } ul { margin: 0; padding-inline-start: var(--rc-space-6); } tbody th { white-space: nowrap; }`,
})
export default class SchedulesPage {
  /** From the query string: practitioner and branch. */
  readonly person = input<string>();
  readonly branch = input<string>();
  protected readonly store = inject(ClinicStore);
  private readonly api = inject(ClinicApi);
  private readonly router = inject(Router);
  private readonly update = inject(UpdateService);
  private readonly notices = injectNotices();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly dayLabel = DAY_LABEL;

  protected readonly options = resource({
    loader: async () => {
      const [practitioners, branches] = await Promise.all([this.api.practitioners(), this.api.branches()]);
      return { practitioners, branches };
    },
  });
  protected readonly who = computed(() => (this.options.hasValue() ? (this.options.value().practitioners.find((p) => p.id === this.person()) ?? this.options.value().practitioners[0]) : undefined));
  protected readonly branches = computed(() => (this.options.hasValue() ? this.options.value().branches.filter((b) => this.who()?.branchIds.includes(b.id)) : []));
  protected readonly where = computed(() => this.branches().find((b) => b.id === this.branch()) ?? this.branches()[0]);

  protected readonly schedule = resource({ params: () => this.who()?.id, loader: ({ params }) => this.api.schedule(params) });
  protected readonly place = resource({ params: () => this.where()?.id, loader: ({ params }) => this.api.branch(params) });
  protected readonly elsewhere = computed(() => (this.schedule.hasValue() ? this.schedule.value().week.filter((w) => w.branchId !== this.where()?.id) : []));
  protected branchName = (id: string | null) => this.options.value()?.branches.find((b) => b.id === id)?.name ?? '';

  protected readonly form = this.fb.group({ week: [[] as Period[], validWeek] });
  protected readonly state = new FormState(this.form);

  protected readonly dialog = viewChild<Dialog>('dialog');
  protected readonly extra = this.fb.group({
    kind: ['leave' as 'leave' | 'extra'], branchId: [''], firstDay: ['', Validators.required], lastDay: [''], wholeDay: [true], from: [''], to: [''], note: [''],
  });
  protected readonly extraState = new FormState(this.extra);
  protected readonly cancelState = new FormState(this.fb.group({}));

  constructor() {
    protectUnsaved(() => this.form.dirty);
    effect(() => {
      const branch = this.where()?.id;
      if (!this.schedule.hasValue() || !branch) return;
      refill(this.form, { week: this.schedule.value().week.filter((w) => w.branchId === branch).map(({ weekday, from, to, roomId }) => ({ weekday, from, to, roomId })) });
    });
  }

  protected show(params: { person?: string; branch?: string }, select: HTMLSelectElement, current: string): void {
    // The page stays the same, so the router does not ask about unsaved work.
    if (!this.update.mayLeave()) {
      select.value = current;
      return;
    }
    this.form.markAsPristine();
    void this.router.navigate(['/settings/schedules'], { queryParams: { person: this.who()?.id, ...params } });
  }
  protected openingHours(): void {
    if (!this.place.hasValue()) return;
    this.form.controls.week.setValue(this.place.value().hours.map((h) => ({ ...h, roomId: null })));
    this.form.markAsDirty();
  }
  protected async save(): Promise<void> {
    const s = this.schedule.value(), branch = this.where()?.id;
    if (!s || !branch) return;
    const saved = await this.state.submit(() => this.api.saveSchedule(s.id, s.version, branch, this.form.getRawValue().week.map((w) => ({ ...w, roomId: w.roomId ?? null }))));
    if (!saved) return;
    this.notices.saved();
    this.schedule.reload();
  }

  protected addException(): void {
    // Without access to every branch, a day off is for the branch on screen.
    this.extra.reset({ branchId: this.store.can('branch.all') ? '' : (this.where()?.id ?? '') });
    this.extraState.reset();
    this.dialog()?.open();
  }
  protected async saveException(id: string): Promise<void> {
    const e = this.extra.getRawValue();
    const oneDay = e.kind === 'extra', timed = oneDay || !e.wholeDay;
    const saved = await this.extraState.submit(() =>
      this.api.addException(id, {
        kind: e.kind, branchId: orNull(e.branchId) ?? (oneDay ? (this.where()?.id ?? null) : null), firstDay: e.firstDay, lastDay: oneDay ? e.firstDay : e.lastDay || e.firstDay,
        from: timed ? orNull(e.from) : null, to: timed ? orNull(e.to) : null, note: orNull(e.note),
      }));
    if (!saved) return;
    this.dialog()?.close();
    this.notices.saved();
    this.schedule.reload();
  }
  protected async cancel(id: string): Promise<void> {
    if ((await this.cancelState.submit(() => this.api.cancelException(id))) === undefined) return;
    this.notices.saved();
    this.schedule.reload();
  }
}
