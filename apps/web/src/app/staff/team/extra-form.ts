import { ChangeDetectionStrategy, Component, inject, input, output, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Alert, Dialog, Field, InputDirective } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { injectSaved, orNull } from '../forms';
import { AMOUNT } from '../money';
import { TeamApi } from '../team-api';

type Kind = 'bonus' | 'deduction' | 'advance';

/** Once, for one month: a bonus, something taken off, or money given before the end of the month (PY-4). */
@Component({
  selector: 'rc-extra-form',
  imports: [Alert, Dialog, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="'staff.pay.extraFor' | t: { name: who()?.name ?? '' }">
      <form id="extra-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="rc-fields">
          <rc-field [label]="'staff.pay.what' | t" [required]="true"><select rcInput formControlName="kind">@for (k of kinds; track k.key) {<option [value]="k.key">{{ k.label | t }}</option>}</select></rc-field>
          <rc-field [label]="'staff.pay.amount' | t" [error]="state.error('amount')" [required]="true"><input rcInput inputmode="decimal" formControlName="amount" autocomplete="off" /></rc-field>
          @if (value().kind === 'advance') {
            <rc-field [label]="'staff.pay.givenOn' | t" [error]="state.error('day')" [required]="true"><input rcInput type="date" [max]="today()" formControlName="day" /></rc-field>
            <rc-field [label]="'staff.pay.method' | t" [error]="state.error('methodId')" [required]="true"><select rcInput formControlName="methodId">@for (m of methods(); track m.id) {<option [value]="m.id">{{ m.name }}</option>}</select></rc-field>
          }
        </div>
        @if (value().kind === 'advance') {<p class="rc-muted">{{ 'staff.pay.advanceText' | t }}</p>}
        <rc-field [label]="'staff.pay.why' | t" [hint]="'staff.pay.whyHint' | t" [error]="state.error('note')"><input rcInput maxlength="200" formControlName="note" autocomplete="off" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="extra-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
})
export class ExtraForm {
  readonly month = input.required<string>();
  readonly today = input.required<string>();
  readonly methods = input.required<readonly { id: string; name: string }[]>();
  readonly saved = output();
  private readonly api = inject(TeamApi);
  private readonly notices = injectSaved();
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly kinds: { key: Kind; label: string }[] = [{ key: 'bonus', label: 'staff.pay.line.bonus' }, { key: 'deduction', label: 'staff.pay.line.takenOff' }, { key: 'advance', label: 'staff.pay.line.advance' }];
  protected readonly who = signal<{ userId: string; name: string } | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({ kind: ['bonus' as Kind], amount: ['', [Validators.required, Validators.pattern(AMOUNT)]], day: [''], methodId: [''], note: [''] });
  protected readonly state = new FormState(this.form);
  protected readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  private key = '';

  open(who: { userId: string; name: string }): void {
    this.who.set(who);
    this.key = crypto.randomUUID();
    this.form.reset({ day: this.today(), methodId: this.methods()[0]?.id ?? '' });
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const who = this.who(), v = this.form.getRawValue(), advance = v.kind === 'advance';
    if (!who || (await this.state.submit(() => this.api.addExtra(this.key, { userId: who.userId, month: this.month(), kind: v.kind, amount: v.amount, note: orNull(v.note), day: advance ? v.day : null, methodId: advance ? v.methodId : null }))) === undefined) return;
    this.dialog().close();
    this.notices.saved();
    this.saved.emit();
  }
}
