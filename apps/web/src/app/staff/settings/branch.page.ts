import { ChangeDetectionStrategy, Component, computed, effect, inject, input, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { type BranchDetail, ROOM_KINDS, type RoomKind } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, type Period, TableCards, TabPage, TabPages, validWeek, WeekHours } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { injectNotices, orNull, refill, ROOM_LABEL } from './shared';

type Room = BranchDetail['rooms'][number];

/** One branch: contact details, opening hours, holidays, rooms. */
@Component({
  selector: 'rc-branch-page',
  imports: [Alert, Dialog, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, RouterLink, TableCards, TabPage, TabPages, TranslatePipe, WeekHours],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './branch.page.html',
  styles: `:host { display: block; max-inline-size: 60rem; } .back { margin-block-end: var(--rc-space-3); } .holiday { display: grid; grid-template-columns: 11rem minmax(0, 1fr) auto; gap: var(--rc-space-2); }`,
})
export default class BranchPage {
  readonly id = input.required<string>();
  protected readonly store = inject(ClinicStore);
  private readonly api = inject(ClinicApi);
  private readonly router = inject(Router);
  private readonly notices = injectNotices();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly timezones = Intl.supportedValuesOf('timeZone');
  protected readonly kindLabel = ROOM_LABEL;
  protected readonly kinds = computed(() => ROOM_KINDS.filter((k) => k !== 'dental_chair' || this.store.has('dental')));
  protected readonly branch = resource({ params: () => this.id(), loader: ({ params }) => this.api.branch(params) });

  protected readonly details = this.fb.group({
    name: ['', [Validators.required, Validators.minLength(2)]], timezone: ['', Validators.required], phone: [''], email: ['', Validators.email], address: [''], portalOpen: [true],
  });
  protected readonly detailsState = new FormState(this.details);
  protected readonly times = this.fb.group({ hours: [[] as Period[], validWeek], holidays: this.fb.array([this.holiday()]) });
  protected readonly timesState = new FormState(this.times);

  private readonly roomDialog = viewChild<Dialog>('roomDialog');
  protected readonly room = signal<Room | null>(null);
  protected readonly roomForm = this.fb.group({ name: ['', Validators.required], kind: ['consultation' as RoomKind] });
  protected readonly roomState = new FormState(this.roomForm);
  protected readonly archiveState = new FormState(this.fb.group({}));

  constructor() {
    protectUnsaved(() => this.details.dirty || this.times.dirty);
    effect(() => {
      if (!this.branch.hasValue()) return;
      const b = this.branch.value();
      refill(this.details, { name: b.name, timezone: b.timezone, phone: b.phone ?? '', email: b.email ?? '', address: b.address ?? '', portalOpen: b.portalOpen });
      if (this.times.dirty) return;
      this.times.controls.holidays.clear();
      b.holidays.forEach((h) => this.times.controls.holidays.push(this.holiday(h.day, h.name)));
      this.times.reset({ hours: b.hours, holidays: b.holidays });
    });
  }
  private holiday(day = '', name = '') {
    return this.fb.group({ day: [day, Validators.required], name: [name, Validators.required] });
  }
  protected addHoliday(): void {
    this.times.controls.holidays.push(this.holiday());
    this.times.markAsDirty();
  }
  protected removeHoliday(i: number): void {
    this.times.controls.holidays.removeAt(i);
    this.times.markAsDirty();
  }

  protected async saveDetails(b: BranchDetail): Promise<void> {
    const { name, timezone, phone, email, address, portalOpen } = this.details.getRawValue();
    this.done(await this.detailsState.submit(() => this.api.saveBranch(b.id, { version: b.version, name, timezone, phone: orNull(phone), email: orNull(email), address: orNull(address), portalOpen })));
  }
  protected async saveTimes(b: BranchDetail): Promise<void> {
    const { hours, holidays } = this.times.getRawValue();
    this.done(await this.timesState.submit(() => this.api.saveHours(b.id, b.version, hours, holidays)));
  }
  private done(result: unknown): void {
    if (result === undefined) return;
    this.notices.saved();
    this.branch.reload();
  }

  protected editRoom(room: Room | null): void {
    this.room.set(room);
    this.roomForm.reset({ name: room?.name ?? '', kind: room?.kind ?? (this.store.has('dental') ? 'dental_chair' : 'consultation') });
    this.roomState.reset();
    this.roomDialog()?.open();
  }
  protected async saveRoom(b: BranchDetail, archived = false): Promise<void> {
    const room = this.room();
    const data = this.roomForm.getRawValue();
    const saved = await this.roomState.submit(() => this.api.saveRoom(b.id, room?.id ?? null, room ? { ...data, version: room.version, archived } : data));
    if (saved) this.roomDialog()?.close();
    this.done(saved);
  }
  protected async archive(b: BranchDetail, dialog: Dialog): Promise<void> {
    if ((await this.archiveState.submit(() => this.api.archiveBranch(b.id, b.version))) === undefined) return;
    dialog.close();
    this.details.markAsPristine();
    this.times.markAsPristine();
    this.notices.saved();
    void this.router.navigate(['/settings/branches']);
  }
}
