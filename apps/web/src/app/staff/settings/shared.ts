import { inject } from '@angular/core';
import type { PaymentKind, RoomKind } from '@rivecore/contracts';
import { I18n, ToastService } from '@rivecore/web-core';
import { injectSaved } from '../forms';

export { orNull, refill, toggle } from '../forms';

export const ROOM_LABEL: Record<RoomKind, string> = { consultation: 'staff.room.consultation', dental_chair: 'staff.room.dentalChair', procedure: 'staff.room.procedure' };
export const PAYMENT_LABEL: Record<PaymentKind, string> = { cash: 'staff.payment.cash', card: 'staff.payment.card', transfer: 'staff.payment.transfer', other: 'staff.payment.other' };

export const AMOUNT = /^\d{1,8}(\.\d{1,2})?$/;

/** "Saved", and the result of sending an invitation. */
export function injectNotices() {
  const toasts = inject(ToastService), i18n = inject(I18n);
  return {
    ...injectSaved(),
    invited: (sent: boolean, email: string) => (sent ? toasts.success(i18n.t('staff.person.invited', { email })) : toasts.error(i18n.t('staff.person.emailFailed'))),
  };
}
