import type { BookingWord } from '@rivecore/contracts';

/** What patients read where the clinic wrote nothing of its own. The same texts as in the portal: `booking-words.spec.ts` compares them. */
export const BOOKING_DEFAULT: Record<BookingWord, string> = {
  service: 'staff.questions.is.service', serviceTitle: 'staff.questions.is.serviceTitle', time: 'staff.questions.is.time', timeTitle: 'staff.questions.is.timeTitle', with: 'staff.questions.is.with',
  patient: 'staff.questions.is.patient', patientTitle: 'staff.questions.is.patientTitle', relation: 'staff.questions.is.relation', fullName: 'staff.questions.is.fullName', birth: 'staff.questions.is.birth', sex: 'staff.questions.is.sex', phone: 'staff.questions.is.phone',
  confirm: 'staff.questions.is.confirm', confirmTitle: 'staff.questions.is.confirmTitle', note: 'staff.questions.is.note',
};
