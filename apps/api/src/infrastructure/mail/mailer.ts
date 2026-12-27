import { createTransport } from 'nodemailer';
import type { Logger } from 'pino';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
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
  constructor(url: string, private readonly from: string, private readonly logger: Logger) {
    this.transport = createTransport({ url, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10_000 });
  }
  async send({ to, subject, text, html }: Mail): Promise<boolean> {
    try {
      await this.transport.sendMail({ from: this.from, to, subject, text, html });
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

/** What `sys.notification_claim` says about one email. No names but the clinic's and, to staff, their own (P-3). */
export interface AppointmentNotice {
  id: string;
  to: string;
  kind: 'booked' | 'moved' | 'cancelled' | 'reminder' | 'day_sheet';
  clinic: string;
  branch: string;
  phone: string | null;
  confirm: boolean;
  times: { day: string; time: string }[];
  name?: string;
  count?: number;
}
const LONG_DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const when = ({ day, time }: { day: string; time: string }) => `${LONG_DAY.format(new Date(`${day}T00:00:00Z`))}, ${time}`;

export function appointmentMail(n: AppointmentNotice, appUrl: string, token: string): Mail {
  if (n.kind === 'day_sheet') {
    return message(n.to, 'Your appointments today', [`Good morning ${n.name},`, `You have ${n.count === 1 ? '1 appointment' : `${n.count} appointments`} today at ${n.clinic}, ${n.branch}. The first is at ${n.times[0]?.time}.`],
      { button: 'Open the day sheet', url: `${appUrl}/appointments/day-sheet` }, 'The clinic can switch this email off in its settings.');
  }
  const many = n.times.length > 1;
  const [subject, intro] = {
    booked: many ? ['Your appointments are booked', 'Your appointments are booked:'] : ['Your appointment is booked', 'Your appointment is booked:'],
    moved: ['Your appointment has a new time', 'Your appointment has a new time:'],
    cancelled: many ? ['Your appointments are cancelled', 'These appointments are cancelled:'] : ['Your appointment is cancelled', 'This appointment is cancelled:'],
    reminder: ['Reminder: your appointment', 'We expect you on:'],
  }[n.kind];
  const call = n.phone ? `call ${n.phone}` : 'call the clinic';
  return message(n.to, subject, [intro, ...n.times.map(when), `${n.clinic}, ${n.branch}`], n.confirm ? { button: 'I will come', url: `${appUrl}/visit#${token}` } : null,
    n.kind === 'cancelled' ? `For a new appointment, please ${call}.` : `If you cannot come, please ${call}.`);
}
