import { afterNextRender, ChangeDetectionStrategy, Component, computed, inject, output, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Alert, Dialog, Field, Icon, InputDirective } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { BranchStore } from '../branch.store';
import { orNull } from '../forms';
import { PatientApi } from '../patient-api';
import { TeamApi } from '../team-api';
import { AttendanceStore } from './attendance.store';
import { Camera } from './camera';
import { findPlace, type Place } from './place';

/** Checking in or out: a picture, the place, and the time of the server (AT-1 to AT-4). Whoever has no camera writes why. */
@Component({
  selector: 'rc-check-dialog',
  imports: [Alert, Camera, Dialog, Field, Icon, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="(way === 'in' ? 'staff.check.inTitle' : 'staff.check.outTitle') | t" (closed)="done.emit()">
      @if (now) {
        <form id="check-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
          @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
          @if (askConsent) {
            <rc-alert kind="info">{{ 'staff.check.notice' | t: { days: now.keepDays ?? 90 } }}</rc-alert>
            <label class="rc-check"><input type="checkbox" [checked]="agreed()" (change)="agree($any($event.target).checked)" />{{ 'staff.check.agree' | t }}</label>
          }
          @if (agreed()) {
            @if (now.selfie) {<rc-camera (taken)="picture.set($event)" />}
            @if (now.location) {<p class="place" role="status"><rc-icon name="pin" />
              {{ placeText() }}</p>
              @if (place() === null) {<div class="again"><button type="button" class="rc-btn" (click)="locate()">{{ 'staff.check.tryPlace' | t }}</button></div>}}
          }
          @if (way === 'in' && branches.all().length > 1) {<rc-field [label]="'staff.branch' | t"><select rcInput formControlName="branchId">@for (b of branches.all(); track b.id) {<option [value]="b.id">{{ b.name }}</option>}</select></rc-field>}
          <rc-field [label]="(!agreed() ? 'staff.check.whyNot' : missing() ? 'staff.check.why' : 'staff.check.note') | t" [required]="missing()" [error]="noteError()"><input rcInput maxlength="200" formControlName="note" autocomplete="off" /></rc-field>
        </form>
      }
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ (way === 'in' ? 'staff.check.later' : 'staff.cancel') | t }}</button>
      <button rcDialogActions type="submit" form="check-form" class="rc-btn rc-btn-primary" [disabled]="state.busy() || place() === 'wait'" [attr.aria-busy]="state.busy()">{{ (way === 'in' ? 'staff.check.in' : 'staff.check.out') | t }}</button>
    </rc-dialog>
  `,
  styles: `.place { display: flex; align-items: center; justify-content: center; gap: var(--rc-space-2); } .again { display: grid; justify-content: center; }`,
})
export class CheckDialog {
  /** Closed, whatever was chosen. */
  readonly done = output();
  private readonly api = inject(TeamApi);
  private readonly uploads = inject(PatientApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly store = inject(AttendanceStore);
  protected readonly branches = inject(BranchStore);
  protected readonly dialog = viewChild.required(Dialog);
  /** As it was when this was opened. */
  protected readonly now = this.store.now();
  protected readonly way = this.now?.may ?? 'in';
  protected readonly agreed = signal(!!this.now?.agreed || !(this.now?.selfie || this.now?.location));
  /** Stays in sight after the tick, so that it can be taken back. */
  protected readonly askConsent = !this.agreed();
  protected readonly picture = signal<Blob | null>(null);
  protected readonly place = signal<Place | null | 'wait'>(null);
  protected readonly placeText = computed(() => { const p = this.place(); return p === 'wait' ? this.i18n.t('staff.check.placeWait') : p ? this.i18n.t('staff.check.placeFound', { m: p.accuracy }) : this.i18n.t('staff.check.noPlace'); });
  /** Something the clinic asks for is not there: then a word why. */
  protected readonly missing = computed(() => (!!this.now?.selfie && !this.picture()) || (!!this.now?.location && this.place() === null));
  protected readonly form = inject(NonNullableFormBuilder).group({ branchId: [this.now?.branchId ?? ''], note: [''] });
  protected readonly state = new FormState(this.form);
  private readonly sent = signal(false);
  protected readonly noteError = () => this.state.error('note') || (this.sent() && this.missing() && !this.form.controls.note.value.trim() ? this.i18n.t('staff.check.whyError') : '');

  constructor() {
    afterNextRender(() => {
      this.dialog().open();
      if (this.agreed()) void this.locate();
    });
  }
  protected agree(yes: boolean): void {
    this.agreed.set(yes);
    this.picture.set(null);
    this.place.set(null);
    if (yes) void this.locate();
  }
  protected async locate(): Promise<void> {
    if (!this.now?.location) return;
    this.place.set('wait');
    const found = await findPlace();
    this.place.set(this.agreed() ? found : null);
  }
  protected async save(): Promise<void> {
    this.sent.set(true);
    const at = this.place(), v = this.form.getRawValue();
    if (at === 'wait' || this.noteError()) return;
    const now = await this.state.submit(async () => {
      const blob = this.picture(), fileId = blob ? await this.uploads.upload(new File([blob], 'picture.jpg', { type: 'image/jpeg' })) : null;
      return this.api.check(this.way, { branchId: this.way === 'in' ? v.branchId || undefined : undefined, lat: at?.lat ?? null, lng: at?.lng ?? null, accuracy: at?.accuracy ?? null, fileId, note: orNull(v.note), agreed: this.agreed() });
    });
    if (!now) return;
    this.toasts.success(this.i18n.t(this.way === 'in' ? 'staff.check.inDone' : 'staff.check.outDone'));
    this.dialog().close();
    this.store.set(now);
  }
}
