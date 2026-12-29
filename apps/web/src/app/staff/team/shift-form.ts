import { ChangeDetectionStrategy, Component, inject, output, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Shift } from '@rivecore/contracts';
import { Alert, Dialog, Field, InputDirective } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { injectSaved } from '../forms';
import { TeamApi } from '../team-api';

/** A forgotten or wrong check-in, put right by a manager, with a reason that everybody sees (AT-7). */
@Component({
  selector: 'rc-shift-form',
  imports: [Alert, Dialog, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="(shift() ? 'staff.team.correct' : 'staff.team.addShift') | t">
      <form id="shift-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        <p><strong>{{ who()?.name }}</strong></p>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        @if (!shift()) {<rc-field [label]="'staff.team.dayName' | t" [error]="state.error('day')" [required]="true"><input rcInput type="date" formControlName="day" /></rc-field>}
        <div class="rc-fields">
          <rc-field [label]="'staff.team.in' | t" [error]="state.error('in')" [required]="true"><input rcInput type="time" formControlName="in" /></rc-field>
          <rc-field [label]="'staff.team.out' | t" [error]="state.error('out')" [required]="true" [hint]="'staff.team.nightHint' | t"><input rcInput type="time" formControlName="out" /></rc-field>
        </div>
        <rc-field [label]="'staff.team.reason' | t" [error]="state.error('reason')" [required]="true"><input rcInput maxlength="300" formControlName="reason" autocomplete="off" /></rc-field>
      </form>
      @if (shift()) {<button rcDialogActions type="button" class="rc-btn rc-btn-danger" [disabled]="state.busy()" (click)="remove()">{{ 'staff.team.removeShift' | t }}</button>}
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="shift-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
})
export class ShiftForm {
  readonly saved = output();
  private readonly api = inject(TeamApi);
  private readonly notices = injectSaved();
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly who = signal<{ id: string; name: string } | null>(null);
  protected readonly shift = signal<Shift | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({ day: ['', Validators.required], in: ['', Validators.required], out: ['', Validators.required], reason: ['', Validators.required] });
  protected readonly state = new FormState(this.form);

  open(who: { id: string; name: string }, day: string, shift: Shift | null): void {
    this.who.set(who);
    this.shift.set(shift);
    this.form.reset({ day, in: shift?.in.at.time ?? '', out: shift?.out?.at.time ?? '' });
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const who = this.who(), s = this.shift(), { day, ...v } = this.form.getRawValue();
    if (who && (await this.state.submit(() => (s ? this.api.saveShift(s.id, { version: s.version, ...v }) : this.api.addShift({ userId: who.id, day, ...v })))) !== undefined) this.finish();
  }
  /** The times do not matter then, only why. */
  protected async remove(): Promise<void> {
    const s = this.shift(), v = this.form.getRawValue();
    if (!s) return;
    this.form.patchValue({ in: v.in || '00:00', out: v.out || '00:00' });
    if ((await this.state.submit(() => this.api.cancelShift(s.id, s.version, v.reason))) !== undefined) this.finish();
  }
  private finish(): void {
    this.dialog().close();
    this.notices.saved();
    this.saved.emit();
  }
}
