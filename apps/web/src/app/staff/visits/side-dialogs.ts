import { ChangeDetectionStrategy, Component, inject, input, output, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { type Encounter, LETTER_KINDS, type LetterKind } from '@rivecore/contracts';
import { addDays } from '@rivecore/domain';
import { Alert, Dialog, Field, InputDirective } from '@rivecore/ui';
import { FormState, I18n, TranslatePipe } from '@rivecore/web-core';
import { dayText } from '../appointment-text';
import { ClinicalApi } from '../clinical-api';
import { LETTER_LABEL } from '../clinical/clinical-text';
import { injectSaved, orNull } from '../forms';
import { today } from '../patients/patient-text';
import { SchedulingApi } from '../scheduling-api';

/** What leaves the visit: a letter, a later addition, a date to come back. */
@Component({
  selector: 'rc-side-dialogs',
  imports: [Alert, Dialog, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog #letterDialog [heading]="'staff.letter.new' | t">
      <form id="letter-form" class="rc-stack" [formGroup]="letter" (ngSubmit)="saveLetter()" novalidate>
        @if (letterState.summary()) {<rc-alert [requestId]="letterState.requestId()">{{ letterState.summary() }}</rc-alert>}
        <rc-field [label]="'staff.field.kind' | t"><select rcInput formControlName="kind" (change)="suggest()">@for (k of kinds; track k) {<option [value]="k">{{ kindLabel[k] | t }}</option>}</select></rc-field>
        <rc-field [label]="'staff.letter.recipient' | t" [error]="letterState.error('recipient')"><input rcInput formControlName="recipient" maxlength="200" autocomplete="off" /></rc-field>
        <rc-field [label]="'staff.letter.body' | t" [error]="letterState.error('body')" [required]="true"><textarea rcInput rows="6" formControlName="body" maxlength="4000"></textarea></rc-field>
        @if (letter.controls.kind.value === 'certificate') {
          <div class="rc-fields"><rc-field [label]="'staff.letter.firstDay' | t" [error]="letterState.error('firstDay')"><input rcInput type="date" formControlName="firstDay" /></rc-field>
            <rc-field [label]="'staff.letter.lastDay' | t" [error]="letterState.error('lastDay')"><input rcInput type="date" formControlName="lastDay" /></rc-field></div>
        }
        <p class="rc-muted">{{ 'staff.letter.fixed' | t }}</p>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="letterDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="letter-form" class="rc-btn rc-btn-primary" [disabled]="letterState.busy()" [attr.aria-busy]="letterState.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
    <rc-dialog #addendumDialog [heading]="'staff.consult.addAddendum' | t">
      <form id="addendum-form" class="rc-stack" [formGroup]="addendum" (ngSubmit)="saveAddendum()" novalidate>
        @if (addendumState.summary()) {<rc-alert [requestId]="addendumState.requestId()">{{ addendumState.summary() }}</rc-alert>}
        <rc-field [label]="'staff.consult.addendum' | t" [hint]="'staff.consult.addendumHint' | t" [error]="addendumState.error('body')" [required]="true"><textarea rcInput rows="5" formControlName="body" maxlength="4000"></textarea></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="addendumDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="addendum-form" class="rc-btn rc-btn-primary" [disabled]="addendumState.busy()" [attr.aria-busy]="addendumState.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
    <rc-dialog #followDialog [heading]="'staff.follow.plan' | t">
      <form id="follow-form" class="rc-stack" [formGroup]="follow" (ngSubmit)="saveFollow()" novalidate>
        @if (followState.summary()) {<rc-alert [requestId]="followState.requestId()">{{ followState.summary() }}</rc-alert>}
        <p class="rc-muted">{{ 'staff.follow.text' | t }}</p>
        <div class="rc-row">@for (c of [7, 14, 30, 90, 180]; track c) {<button type="button" class="rc-btn" (click)="follow.controls.dueOn.setValue(later(c))">{{ 'staff.follow.inDays' | t: { n: c } }}</button>}</div>
        <rc-field [label]="'staff.follow.due' | t" [error]="followState.error('dueOn')" [required]="true"><input rcInput type="date" formControlName="dueOn" /></rc-field>
        <rc-field [label]="'staff.consult.reason' | t" [error]="followState.error('reason')" [required]="true"><input rcInput formControlName="reason" maxlength="200" autocomplete="off" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="followDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="follow-form" class="rc-btn rc-btn-primary" [disabled]="followState.busy()" [attr.aria-busy]="followState.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
})
export class SideDialogs {
  readonly visit = input.required<Encounter>();
  readonly patientName = input.required<string>();
  readonly changed = output();
  private readonly api = inject(ClinicalApi);
  private readonly scheduling = inject(SchedulingApi);
  private readonly i18n = inject(I18n);
  private readonly notices = injectSaved();
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly letterDialog = viewChild.required<Dialog>('letterDialog');
  private readonly addendumDialog = viewChild.required<Dialog>('addendumDialog');
  private readonly followDialog = viewChild.required<Dialog>('followDialog');
  protected readonly kinds = LETTER_KINDS;
  protected readonly kindLabel = LETTER_LABEL;
  protected readonly later = (days: number) => addDays(today(), days);
  protected readonly letter = this.fb.group({ kind: ['certificate' as LetterKind], recipient: [''], body: ['', Validators.required], firstDay: [''], lastDay: [''] });
  protected readonly letterState = new FormState(this.letter);
  protected readonly addendum = this.fb.group({ body: ['', Validators.required] });
  protected readonly addendumState = new FormState(this.addendum);
  protected readonly follow = this.fb.group({ dueOn: ['', Validators.required], reason: ['', Validators.required] });
  protected readonly followState = new FormState(this.follow);

  openLetter(): void {
    this.letter.reset();
    this.letterState.reset();
    this.suggest();
    this.letterDialog().open();
  }
  openAddendum(): void {
    this.addendum.reset();
    this.addendumState.reset();
    this.addendumDialog().open();
  }
  openFollow(): void {
    this.follow.reset({ dueOn: this.later(14), reason: '' });
    this.followState.reset();
    this.followDialog().open();
  }
  /** A first sentence, until somebody writes their own. */
  protected suggest(): void {
    const { kind, body } = this.letter.controls;
    if (body.dirty) return;
    body.reset(this.i18n.t(kind.value === 'certificate' ? 'staff.letter.certificateText' : 'staff.letter.referralText', { name: this.patientName(), day: dayText(this.visit().visit.day) }));
  }
  protected async saveLetter(): Promise<void> {
    const { kind, body, ...v } = this.letter.getRawValue(), days = kind === 'certificate';
    const data = { kind, body, recipient: orNull(v.recipient), firstDay: days ? orNull(v.firstDay) : null, lastDay: days ? orNull(v.lastDay) : null };
    if (await this.letterState.submit(() => this.api.addLetter(this.visit().id, data))) this.finish(this.letterDialog());
  }
  protected async saveAddendum(): Promise<void> {
    if (await this.addendumState.submit(() => this.api.addAddendum(this.visit().id, this.addendum.getRawValue().body))) this.finish(this.addendumDialog());
  }
  protected async saveFollow(): Promise<void> {
    const { branchId, patientId, practitionerId } = this.visit();
    if (await this.followState.submit(() => this.scheduling.addRecall({ branchId, patientId, practitionerId, ...this.follow.getRawValue() }))) this.finish(this.followDialog());
  }
  private finish(dialog: Dialog): void {
    dialog.close();
    this.notices.saved();
    this.changed.emit();
  }
}
