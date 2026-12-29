import type { EmailProvider, PatientMessage, WhatsappProvider } from '@rivecore/contracts';

/** Texts of the messages page. */
export const MESSAGE: Record<PatientMessage, { name: string; when: string; sample: string }> = {
  booked: { name: 'platform.msg.booked', when: 'platform.msg.bookedWhen', sample: 'platform.msg.bookedSample' },
  requested: { name: 'platform.msg.requested', when: 'platform.msg.requestedWhen', sample: 'platform.msg.requestedSample' },
  confirmed: { name: 'platform.msg.confirmed', when: 'platform.msg.confirmedWhen', sample: 'platform.msg.confirmedSample' },
  moved: { name: 'platform.msg.moved', when: 'platform.msg.movedWhen', sample: 'platform.msg.movedSample' },
  cancelled: { name: 'platform.msg.cancelled', when: 'platform.msg.cancelledWhen', sample: 'platform.msg.cancelledSample' },
  reminder: { name: 'platform.msg.reminder', when: 'platform.msg.reminderWhen', sample: 'platform.msg.reminderSample' },
  recall: { name: 'platform.msg.recall', when: 'platform.msg.recallWhen', sample: 'platform.msg.recallSample' },
};
/** In the order things happen. */
export const MESSAGES = Object.keys(MESSAGE) as PatientMessage[];
export const EMAIL_SERVICE: Record<EmailProvider, { name: string; help: string; secret: string }> = {
  platform: { name: 'platform.mail.platform', help: 'platform.mail.platformHelp', secret: 'platform.mail.key' },
  brevo: { name: 'platform.mail.brevo', help: 'platform.mail.brevoHelp', secret: 'platform.mail.key' },
  sendgrid: { name: 'platform.mail.sendgrid', help: 'platform.mail.sendgridHelp', secret: 'platform.mail.key' },
  mailgun: { name: 'platform.mail.mailgun', help: 'platform.mail.mailgunHelp', secret: 'platform.mail.key' },
  postmark: { name: 'platform.mail.postmark', help: 'platform.mail.postmarkHelp', secret: 'platform.mail.token' },
  resend: { name: 'platform.mail.resend', help: 'platform.mail.resendHelp', secret: 'platform.mail.key' },
  smtp: { name: 'platform.mail.smtp', help: 'platform.mail.smtpHelp', secret: 'platform.mail.password' },
};
export const WHATSAPP_SERVICE: Record<WhatsappProvider, { name: string; help: string }> = {
  meta: { name: 'platform.wa.meta', help: 'platform.wa.metaHelp' },
  twilio: { name: 'platform.wa.twilio', help: 'platform.wa.twilioHelp' },
};
/** The codes of the API. Anything new is "refused". */
const ERROR: Record<string, string> = {
  key_refused: 'platform.send.keyRefused', sender_refused: 'platform.send.senderRefused', refused: 'platform.send.refused', too_many: 'platform.send.tooMany', service_down: 'platform.send.serviceDown',
  host_refused: 'platform.send.hostRefused', template_refused: 'platform.send.templateRefused', bad_number: 'platform.send.badNumber', key_unreadable: 'platform.send.keyUnreadable', not_set_up: 'platform.send.notSetUp',
};
export const sendError = (code: string | null | undefined) => ERROR[code ?? ''] ?? 'platform.send.refused';
