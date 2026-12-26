import { inject } from '@angular/core';
import type { AbstractControl, FormControl } from '@angular/forms';
import type { PaymentKind, RoomKind } from '@rivecore/contracts';
import { I18n, ToastService } from '@rivecore/web-core';

export const ROOM_LABEL: Record<RoomKind, string> = { consultation: 'staff.room.consultation', dental_chair: 'staff.room.dentalChair', procedure: 'staff.room.procedure' };
export const PAYMENT_LABEL: Record<PaymentKind, string> = { cash: 'staff.payment.cash', card: 'staff.payment.card', transfer: 'staff.payment.transfer', other: 'staff.payment.other' };

export const AMOUNT = /^\d{1,8}(\.\d{1,2})?$/;
/** Leaving a field empty means "no value", not empty text. */
export const orNull = (text: string) => text.trim() || null;

/** Ticks one entry of a list of checkboxes. */
export function toggle<T>(control: FormControl<T[]>, value: T, on: boolean): void {
  control.setValue(on ? [...control.value, value] : control.value.filter((v) => v !== value));
  control.markAsDirty();
  control.markAsTouched();
}
/** Fills a form from the server, but not over what someone is typing. */
export function refill(form: AbstractControl, value: unknown): void {
  if (!form.dirty) form.reset(value);
}

/** "Saved", and the result of sending an invitation. */
export function injectNotices() {
  const toasts = inject(ToastService), i18n = inject(I18n);
  return {
    saved: () => toasts.success(i18n.t('staff.saved')),
    failed: (e: unknown) => toasts.error((e as Error).message),
    invited: (sent: boolean, email: string) => (sent ? toasts.success(i18n.t('staff.person.invited', { email })) : toasts.error(i18n.t('staff.person.emailFailed'))),
  };
}
