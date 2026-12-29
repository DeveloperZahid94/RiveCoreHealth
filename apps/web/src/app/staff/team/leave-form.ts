import { ChangeDetectionStrategy, Component, computed, inject, input, output, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { LeaveBalance } from '@rivecore/contracts';
import { Alert, Dialog, Field, InputDirective } from '@rivecore/ui';
import { FormState, I18n, TranslatePipe } from '@rivecore/web-core';
import { injectSaved, orNull } from '../forms';
import { TeamApi } from '../team-api';

/** Asks for leave, or writes it down for somebody else: then it counts at once. */
@Component({
  selector: 'rc-leave-form',
  imports: [Alert, Dialog, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="(people().length ? 'staff.team.leave.add' : 'staff.team.leave.ask') | t">
      <form id="leave-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        @if (people().length) {<rc-field [label]="'staff.team.person' | t" [error]="state.error('userId')" [required]="true"><select rcInput formControlName="userId"><option value="">{{ 'staff.choose' | t }}</option>@for (p of people(); track p.id) {<option [value]="p.id">{{ p.name }}</option>}</select></rc-field>}
        <rc-field [label]="'staff.team.leave.kind' | t" [hint]="left()" [error]="state.error('typeId')" [required]="true"><select rcInput formControlName="typeId">@for (b of balances(); track b.typeId) {<option [value]="b.typeId">{{ b.name }}</option>}</select></rc-field>
        <div class="rc-fields">
          <rc-field [label]="'staff.team.leave.first' | t" [error]="state.error('firstDay')" [required]="true"><input rcInput type="date" formControlName="firstDay" /></rc-field>
          @if (!half()) {<rc-field [label]="'staff.team.leave.last' | t" [error]="state.error('lastDay')" [required]="true"><input rcInput type="date" [min]="form.controls.firstDay.value" formControlName="lastDay" /></rc-field>}
        </div>
        <label class="rc-check"><input type="checkbox" formControlName="halfDay" />{{ 'staff.team.leave.half' | t }}</label>
        <rc-field [label]="'staff.team.note' | t" [hint]="'staff.team.leave.noteHint' | t" [error]="state.error('note')"><input rcInput maxlength="300" formControlName="note" autocomplete="off" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="leave-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ (people().length ? 'staff.save' : 'staff.team.leave.send') | t }}</button>
    </rc-dialog>
  `,
})
export class LeaveForm {
  readonly mine = input<readonly LeaveBalance[]>([]);
  /** Filled for a manager. */
  readonly people = input<readonly { id: string; name: string; balances: LeaveBalance[] }[]>([]);
  readonly saved = output();
  private readonly api = inject(TeamApi);
  private readonly i18n = inject(I18n);
  private readonly notices = injectSaved();
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly form = inject(NonNullableFormBuilder).group({ userId: [''], typeId: ['', Validators.required], firstDay: ['', Validators.required], lastDay: [''], halfDay: [false], note: [''] });
  protected readonly state = new FormState(this.form);
  private readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  protected readonly half = computed(() => !!this.value().halfDay);
  protected readonly balances = computed(() => (this.people().length ? (this.people().find((p) => p.id === this.value().userId) ?? this.people()[0]).balances : this.mine()));
  protected readonly left = computed(() => {
    const b = this.balances().find((x) => x.typeId === this.value().typeId);
    return b && b.left !== null ? this.i18n.t('staff.team.leave.left', { n: b.left }) : '';
  });

  open(): void {
    this.form.reset({ typeId: this.balances()[0]?.typeId ?? '' });
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const { userId, note, ...v } = this.form.getRawValue(), data = { ...v, lastDay: v.halfDay || !v.lastDay ? v.firstDay : v.lastDay, note: orNull(note) }, manager = this.people().length > 0;
    this.form.controls.userId.setErrors(manager && !userId ? { required: true } : null);
    if ((await this.state.submit<unknown>(() => (manager ? this.api.addLeave(userId, data) : this.api.askLeave(data)))) === undefined) return;
    this.dialog().close();
    this.notices.saved();
    this.saved.emit();
  }
}
