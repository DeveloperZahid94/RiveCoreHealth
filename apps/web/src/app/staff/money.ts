import { inject, Pipe, type PipeTransform } from '@angular/core';
import { formatMoney } from '@rivecore/domain';
import { ClinicStore } from './clinic.store';

/** An amount in the clinic's currency. */
@Pipe({ name: 'money' })
export class MoneyPipe implements PipeTransform {
  private readonly store = inject(ClinicStore);
  transform = (amount: string) => formatMoney(amount, this.store.clinic()?.currency ?? 'USD', this.store.clinic()?.locale);
}
export const AMOUNT = /^\d{1,8}(\.\d{1,2})?$/;
