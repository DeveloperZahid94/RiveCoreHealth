import { ChangeDetectionStrategy, Component, computed, effect, forwardRef, input, signal } from '@angular/core';
import { type ControlValueAccessor, NG_VALUE_ACCESSOR, type ValidatorFn } from '@angular/forms';
import { ageOn } from '@rivecore/domain';
import { Field, InputDirective } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { today } from './patient-text';

export interface Birth {
  date: string;
  estimated: boolean;
}
const OLDEST = 130;
export const validBirth: ValidatorFn = (c) => {
  const { date } = c.value as Birth;
  if (!date) return { required: true };
  return date > today() || Number(date.slice(0, 4)) < Number(today().slice(0, 4)) - OLDEST ? { birth: true } : null;
};

/** A date of birth; or an age, when that is all the patient knows. */
@Component({
  selector: 'rc-birth-field',
  imports: [Field, InputDirective, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => BirthField), multi: true }],
  template: `
    @if (byAge()) {
      <rc-field [label]="'staff.patient.ageYears' | t" [error]="error()" [required]="true"><input rcInput type="number" inputmode="numeric" min="0" max="130" [value]="age()" [disabled]="disabled()" (input)="fromAge($any($event.target).value)" (blur)="touched()" /></rc-field>
    } @else {
      <rc-field [label]="'staff.patient.birthDate' | t" [error]="error()" [required]="true"><input rcInput type="date" min="1880-01-01" [max]="max" [value]="value().date" [disabled]="disabled()" (input)="set({ date: $any($event.target).value, estimated: false })" (blur)="touched()" /></rc-field>
    }
    <label class="rc-check"><input type="checkbox" [checked]="byAge()" [disabled]="disabled()" (change)="switch($any($event.target).checked)" />{{ 'staff.patient.onlyAge' | t }}</label>
  `,
  styles: `:host { display: grid; align-content: start; }`,
})
export class BirthField implements ControlValueAccessor {
  readonly error = input('');
  protected readonly max = today();
  protected readonly value = signal<Birth>({ date: '', estimated: false });
  protected readonly byAge = signal(false);
  protected readonly disabled = signal(false);
  protected readonly age = computed(() => {
    const { date } = this.value();
    if (!date || date > today()) return '';
    const a = ageOn(date, today());
    return String(a.unit === 'years' ? a.value : Math.floor(a.value / 12));
  });
  private changed: (v: Birth) => void = () => undefined;
  protected touched: () => void = () => undefined;

  constructor() {
    effect(() => this.byAge.set(this.value().estimated));
  }
  protected set(v: Birth): void {
    this.value.set(v);
    this.changed(v);
  }
  /** Today, that many years ago: the age is right today and a year from now. */
  protected fromAge(text: string): void {
    const years = Number(text), now = today();
    const day = now.slice(5) === '02-29' ? '02-28' : now.slice(5);
    this.set({ date: /^\d{1,3}$/.test(text) && years <= OLDEST ? `${String(Number(now.slice(0, 4)) - years).padStart(4, '0')}-${day}` : '', estimated: true });
  }
  protected switch(byAge: boolean): void {
    this.set({ date: '', estimated: byAge });
  }

  writeValue = (v: Birth | null) => this.value.set(v ?? { date: '', estimated: false });
  registerOnChange = (fn: (v: Birth) => void) => void (this.changed = fn);
  registerOnTouched = (fn: () => void) => void (this.touched = fn);
  setDisabledState = (off: boolean) => this.disabled.set(off);
}
