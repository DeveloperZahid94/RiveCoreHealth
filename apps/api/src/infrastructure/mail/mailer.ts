import { createTransport } from 'nodemailer';
import type { Logger } from 'pino';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Shown in front of the address, where a clinic sends through the platform's mail server; and where answers go. */
  fromName?: string;
  replyTo?: string;
  /** How long its link works. Without it a failed email is not tried again. */
  validMinutes?: number;
}
export interface Mailer {
  /** False if it could not be handed over. Never throws. */
  send(mail: Mail): Promise<boolean>;
}

/** Plain SMTP: Mailpit in development, a transactional service in production. */
export class SmtpMailer implements Mailer {
  private readonly transport;
  constructor(url: string, private readonly from: string, private readonly logger: Logger, requireTLS = false) {
    this.transport = createTransport({ url, requireTLS, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10_000 });
  }
  async send({ to, subject, text, html, fromName, replyTo }: Mail): Promise<boolean> {
    try {
      await this.transport.sendMail({ from: fromName ? { name: fromName, address: /<([^>]+)>/.exec(this.from)?.[1] ?? this.from } : this.from, to, subject, text, html, ...(replyTo ? { replyTo } : {}) });
      return true;
    } catch (err) {
      // Only the kind of failure: the message can contain the address (P-1).
      this.logger.error({ code: (err as { code?: string }).code }, 'Email could not be sent');
      return false;
    }
  }
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function message(to: string, subject: string, lines: string[], link: { button: string; url: string } | null, note: string): Mail {
  return {
    to, subject,
    text: [...lines, ...(link ? [`${link.button}: ${link.url}`] : []), note, 'RiveCoreHealth'].filter(Boolean).join('\n\n'),
    html: `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#f5f7f8;color:#17212b;font:16px/1.5 Arial,sans-serif">
<div style="max-width:520px;margin:auto;padding:32px;background:#fff;border-radius:10px">
<h1 style="margin:0 0 16px;font-size:20px">${escape(subject)}</h1>${lines.map((l) => `<p>${escape(l)}</p>`).join('')}
${link ? `<p style="margin:24px 0"><a href="${escape(link.url)}" style="display:inline-block;padding:12px 20px;border-radius:6px;background:#0f766e;color:#fff;font-weight:bold;text-decoration:none">${escape(link.button)}</a></p>` : ''}
<p style="color:#4d5b67;font-size:14px">${escape(note)}</p></div></body></html>`,
  };
}

export const invitationMail = (to: string, name: string, organisation: string, url: string): Mail => ({
  ...message(to, `You are invited to ${organisation}`, [`Hello ${name},`, `Your ${organisation} account on RiveCoreHealth is ready. Choose a password to start.`],
    { button: 'Accept the invitation', url }, 'The link works once and for 7 days. If you did not expect this email, you can ignore it.'),
  validMinutes: 7 * 24 * 60,
});

export const passwordResetMail = (to: string, name: string, url: string): Mail => ({
  ...message(to, 'Choose a new password', [`Hello ${name},`, 'Someone, probably you, asked to reset your RiveCoreHealth password.'],
    { button: 'Choose a new password', url }, 'The link works once and for 30 minutes. If it was not you, ignore this email: your password stays the same.'),
  validMinutes: 30,
});

/** For the patient portal. Says the same whether or not the address is known. */
export const codeMail = (to: string, clinic: string, code: string): Mail => ({
  ...message(to, `Your code for ${clinic}`, ['Enter this code on the page where you asked for it:', `${code.slice(0, 3)} ${code.slice(3)}`], null,
    'The code works once and for 5 minutes. Never tell it to anyone, also not to the clinic. If you did not ask for it, ignore this email.'),
  validMinutes: 4,
});

/** From the console, to see whether the clinic's email service works. */
export const testMail = (to: string, clinic: string): Mail => message(to, `Test email for ${clinic}`, ['This is a test. The email service of this clinic works.', 'Patients get their appointment emails from the same address.'], null, 'Nothing needs to be done.');

/** What `sys.owner_mail_claim` says: about the clinic's account with us, never about patients. */
export interface OwnerNotice {
  id: string;
  to: string;
  name: string;
  clinic: string;
  kind: 'next_step' | 'status' | 'support_request' | 'support_opened' | 'export_ready' | 'ticket_reply';
  status?: string;
  at?: string;
  now?: string;
  admin?: string;
  reason?: string;
  scope?: string;
  minutes?: number;
  person?: string;
  ticket?: string;
  number?: number;
}
/** For our own team: a clinic wrote. Not what it wrote, which can be about a patient. */
export interface TicketNotice { id: string; number: number; clinic: string; urgent: boolean; to: string[] }
export const ticketMail = (n: TicketNotice, to: string, appUrl: string): Mail =>
  message(to, `${n.urgent ? 'Urgent: r' : 'R'}equest T-${n.number} from ${n.clinic}`, ['Hello,', `${n.clinic} waits for an answer to request T-${n.number}.`], { button: 'Open the request', url: `${appUrl}/platform/tickets/${n.id}` }, 'You get this email because you are on the support team of RiveCoreHealth.');

export function ownerMail(n: OwnerNotice, appUrl: string): Mail {
  const hello = `Hello ${n.name},`, manage = 'You get this email because you manage the clinic on RiveCoreHealth.', copy = { button: 'Take a copy of your data', url: `${appUrl}/settings/copies` };
  if (n.kind === 'support_request') {
    return message(n.to, 'RiveCoreHealth support asks to look into your clinic', [hello, `${n.admin} asks to look into ${n.clinic} for ${n.minutes} minutes, ${n.scope === 'records' ? 'including patient records' : 'without patient records'}. They can only look, not change anything.`, `Their reason: ${n.reason}`],
      { button: 'Answer the request', url: `${appUrl}/settings/support` }, 'Without your answer nobody gets in. The request ends after 24 hours. If you did not expect it, refuse it and tell us.');
  }
  if (n.kind === 'support_opened') {
    return message(n.to, 'RiveCoreHealth opened your clinic to look at it', [hello, `${n.admin} opened ${n.clinic} for ${n.minutes} minutes and sees what ${n.person} sees. They can only look, not change anything. It is written in your activity log.`, `Their reason: ${n.reason}`],
      { button: 'See it, or end it now', url: `${appUrl}/settings/support` }, 'If you did not expect this, end it and answer this email.');
  }
  if (n.kind === 'ticket_reply') return message(n.to, `Answer to your request T-${n.number}`, [hello, 'Our support team answered your request. Open it to read the answer.'], { button: 'Open the request', url: `${appUrl}/tickets/${n.ticket}` }, 'You get this email because you wrote to RiveCoreHealth support.');
  if (n.kind === 'export_ready') return message(n.to, 'Your copy is ready', [hello, `The copy of the data of ${n.clinic} is ready. It stays for three days.`], { button: 'Download it', url: `${appUrl}/settings/copies` }, 'It contains health information: keep it in a safe place. If you did not ask for it, change your password and tell us.');
  if (n.kind === 'status') {
    const [subject, line] = {
      active: ['Your account is active', `${n.clinic} can use everything again. Thank you.`],
      trial: ['Your trial goes on', `The trial of ${n.clinic} goes on.`],
      past_due: ['Your subscription was not renewed', `We did not receive the renewal for ${n.clinic}. Nothing changes for two weeks; after that you can look at everything but not add anything.`],
      read_only: ['Your account is read-only', `At ${n.clinic} you can look at everything, but not add or change anything. Pay the subscription to go on.`],
      suspended: ['Your account is suspended', `${n.clinic} is suspended. As an owner you can still sign in and take a copy of your data.`],
      closed: ['Your account is closed', `The account of ${n.clinic} is closed. Answer this email if you need a copy.`],
    }[n.status ?? ''] ?? ['Your account has changed', `Something changed about the account of ${n.clinic}.`];
    return message(n.to, subject, [hello, line], n.status === 'suspended' ? copy : null, manage);
  }
  const day = LONG_DAY.format(new Date(n.at ?? ''));
  return n.now === 'trial'
    ? message(n.to, 'Your trial ends soon', [hello, `The trial of ${n.clinic} ends on ${day}. After that you can look at everything, but not add anything until there is a subscription.`], null, 'To go on, answer this email and tell us which plan you want.')
    : message(n.to, 'Your subscription needs your attention', [hello, n.status === 'past_due' ? `The paid period of ${n.clinic} ends on ${day}. Renew it before then, and nothing changes.`
      : n.status === 'suspended' ? `${n.clinic} will be suspended on ${day}, because the subscription is not paid.` : `From ${day} you can only look at the data of ${n.clinic}, because the subscription is not paid.`], n.status === 'suspended' ? copy : null, manage);
}

/** What `sys.notification_claim` says about one message. No names but the clinic's and, to staff, their own (P-3). */
export interface AppointmentNotice {
  id: string;
  tenantId: string;
  channel: 'email' | 'whatsapp';
  /** The address, or the phone number as the clinic wrote it. */
  to: string;
  kind: 'booked' | 'confirmed' | 'moved' | 'cancelled' | 'reminder' | 'day_sheet' | 'stock' | 'requested' | 'recall';
  /** The clinic's public address, when its portal is open. */
  portal: string | null;
  clinic: string;
  branch: string;
  phone: string | null;
  confirm: boolean;
  times?: { day: string; time: string }[];
  name?: string;
  count?: number;
  low?: number;
  expiring?: number;
  expired?: number;
}
const LONG_DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const when = ({ day, time }: { day: string; time: string }) => `${LONG_DAY.format(new Date(`${day}T00:00:00Z`))}, ${time}`;

export function appointmentMail(n: AppointmentNotice, appUrl: string, token: string): Mail {
  const times = n.times ?? [];
  if (n.kind === 'stock') {
    const say = (count = 0, what: string) => (count ? [`${count} ${count === 1 ? 'item' : 'items'} ${what}`] : []);
    return message(n.to, 'Stock that needs attention', [`Good morning ${n.name},`, `At ${n.clinic}, ${n.branch}:`, ...say(n.low, 'to order again'), ...say(n.expiring, 'expiring soon'), ...say(n.expired, 'expired')],
      { button: 'Open the stock list', url: `${appUrl}/inventory/stock` }, 'The clinic can switch this email off in its settings.');
  }
  if (n.kind === 'day_sheet') {
    return message(n.to, 'Your appointments today', [`Good morning ${n.name},`, `You have ${n.count === 1 ? '1 appointment' : `${n.count} appointments`} today at ${n.clinic}, ${n.branch}. The first is at ${times[0]?.time}.`],
      { button: 'Open the day sheet', url: `${appUrl}/appointments/day-sheet` }, 'The clinic can switch this email off in its settings.');
  }
  const call = n.phone ? `call ${n.phone}` : 'call the clinic';
  if (n.kind === 'recall') {
    return message(n.to, 'Time for your next visit', [`It is time to plan your next visit at ${n.clinic}, ${n.branch}.`, n.portal ? `Choose a time that suits you, or ${call}.` : `To make an appointment, please ${call}.`],
      n.portal ? { button: 'Choose a time', url: `${appUrl}/c/${n.portal}/book` } : null, `No more emails like this one: ${appUrl}/stop-emails#${token}`);
  }
  const many = times.length > 1;
  const [subject, intro] = {
    booked: many ? ['Your appointments are booked', 'Your appointments are booked:'] : ['Your appointment is booked', 'Your appointment is booked:'],
    confirmed: ['Your appointment is confirmed', 'Your appointment is confirmed. We expect you on:'],
    moved: ['Your appointment has a new time', 'Your appointment has a new time:'],
    cancelled: many ? ['Your appointments are cancelled', 'These appointments are cancelled:'] : ['Your appointment is cancelled', 'This appointment is cancelled:'],
    requested: ['We have your request', 'You asked for this time. The clinic will answer by email:'],
    reminder: ['Reminder: your appointment', 'We expect you on:'],
  }[n.kind];
  // Behind the code they can also cancel or move it.
  const see = n.portal && n.kind !== 'cancelled' ? { button: 'See your appointment', url: `${appUrl}/c/${n.portal}/visits` } : null;
  return message(n.to, subject, [intro, ...times.map(when), `${n.clinic}, ${n.branch}`], n.confirm ? { button: 'I will come', url: `${appUrl}/visit#${token}` } : see,
    n.kind === 'cancelled' ? `For a new appointment, please ${call}.` : `If you cannot come, please ${call}.`);
}

/** The values of a WhatsApp template, in this order: where, when, and the number to call. The same rule: nobody's name. */
export function whatsappValues(n: AppointmentNotice): string[] {
  const times = n.times ?? [], place = `${n.clinic}, ${n.branch}`, phone = n.phone ?? 'the clinic';
  return n.kind === 'recall' ? [place, phone] : [place, `${times[0] ? when(times[0]) : ''}${times.length > 1 ? ` and ${times.length - 1} more` : ''}`, phone];
}
