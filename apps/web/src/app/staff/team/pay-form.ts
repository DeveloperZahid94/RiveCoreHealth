import { ChangeDetectionStrategy, Component, inject, output, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type FormArray, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { PAY_KINDS, type PayKind, type Payroll } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { injectSaved } from '../forms';
import { AMOUNT } from '../money';
import { TeamApi } from '../team-api';
import { PAY_KIND } from './team-text';

type Person = Payroll['team'][number];

/** What a person earns, and what comes on top or goes off every month (PY-1). */
@Component({
  selector: 'rc-pay-form',
  imports: [Alert, Dialog, Field, Icon, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="'staff.pay.of' | t: { name: person()?.name ?? '' }">
      <form id="pay-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="rc-fields">
          <rc-field [label]="'staff.pay.paidBy' | t" [required]="true"><select rcInput formControlName="kind">@for (k of kinds; track k) {<option [value]="k">{{ kindLabel[k] | t }}</option>}</select></rc-field>
          <rc-field [label]="'staff.pay.rate' | t" [error]="state.error('rate')" [required]="true"><input rcInput inputmode="decimal" formControlName="rate" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.pay.overtimeRate' | t" [hint]="'staff.pay.overtimeHint' | t" [error]="state.error('overtimeRate')"><input rcInput inputmode="decimal" formControlName="overtimeRate" autocomplete="off" /></rc-field>
        </div>
        @if (value().kind === 'monthly') {<label class="rc-check"><input type="checkbox" formControlName="extraDays" />{{ 'staff.pay.extraDays' | t }}</label>}
        @for (list of lists; track list.key) {
          <fieldset class="rc-group" [formArrayName]="list.key"><legend>{{ list.label | t }}</legend>
            @for (row of form.controls[list.key].controls; track row; let i = $index) {<div class="row" [formGroupName]="i">
              <rc-field [label]="'staff.field.name' | t" [required]="true"><input rcInput maxlength="60" formControlName="name" autocomplete="off" /></rc-field>
              <rc-field [label]="'staff.pay.amount' | t" [required]="true"><input rcInput inputmode="decimal" formControlName="amount" autocomplete="off" /></rc-field>
              <button type="button" class="rc-btn rc-btn-icon" [attr.aria-label]="'staff.pay.removeLine' | t: { n: i + 1 }" (click)="form.controls[list.key].removeAt(i)"><rc-icon name="close" /></button></div>}
            @if (form.controls[list.key].length < 10) {<button type="button" class="rc-btn" (click)="add(form.controls[list.key], '', '')"><rc-icon name="plus" />{{ list.add | t }}</button>}</fieldset>
        }
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="pay-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `.row { display: grid; grid-template-columns: 1fr 8rem auto; align-items: end; gap: var(--rc-space-2); } @media (max-width: 600px) { .row { grid-template-columns: 1fr 6rem auto; } }`,
})
export class PayForm {
  readonly saved = output();
  private readonly api = inject(TeamApi);
  private readonly notices = injectSaved();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly kinds = PAY_KINDS;
  protected readonly kindLabel = PAY_KIND;
  protected readonly lists = [{ key: 'additions', label: 'staff.pay.additions', add: 'staff.pay.addAddition' }, { key: 'deductions', label: 'staff.pay.deductions', add: 'staff.pay.addDeduction' }] as const;
  protected readonly person = signal<Person | null>(null);
  protected readonly form = this.fb.group({
    kind: ['monthly' as PayKind], rate: ['', [Validators.required, Validators.pattern(AMOUNT)]], overtimeRate: ['', Validators.pattern(AMOUNT)], extraDays: [false], additions: this.fb.array([this.line('', '')]), deductions: this.fb.array([this.line('', '')]),
  });
  protected readonly state = new FormState(this.form);
  protected readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });

  private line(name: string, amount: string) {
    return this.fb.group({ name: [name, Validators.required], amount: [amount, [Validators.required, Validators.pattern(AMOUNT)]] });
  }
  protected add = (to: FormArray<ReturnType<PayForm['line']>>, name: string, amount: string) => to.push(this.line(name, amount));

  open(p: Person): void {
    this.person.set(p);
    for (const { key } of this.lists) {
      this.form.controls[key].clear();
      for (const x of p.pay?.[key] ?? []) this.add(this.form.controls[key], x.name, x.amount);
    }
    this.form.controls.kind.reset(p.pay?.kind ?? 'monthly');
    this.form.controls.rate.reset(p.pay?.rate ?? '');
    this.form.controls.overtimeRate.reset(p.pay?.overtimeRate ?? '');
    this.form.controls.extraDays.reset(p.pay?.extraDays ?? false);
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const p = this.person();
    if (!p || (await this.state.submit(() => this.api.savePay(p.id, { version: p.pay?.version ?? null, ...this.form.getRawValue() }))) === undefined) return;
    this.dialog().close();
    this.notices.saved();
    this.saved.emit();
  }
}
