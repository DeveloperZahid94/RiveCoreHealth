import { createTransport } from 'nodemailer';
import type { Logger } from 'pino';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}
export interface Mailer {
  /** False if it could not be handed over. Never throws. */
  send(mail: Mail): Promise<boolean>;
}

/** Plain SMTP: Mailpit in development, a transactional service in production. A queue with retries comes in Phase 4. */
export class SmtpMailer implements Mailer {
  private readonly transport;
  constructor(url: string, private readonly from: string, private readonly logger: Logger) {
    this.transport = createTransport({ url, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10_000 });
  }
  async send(mail: Mail): Promise<boolean> {
    try {
      await this.transport.sendMail({ from: this.from, ...mail });
      return true;
    } catch (err) {
      // Only the kind of failure: the message can contain the address (P-1).
      this.logger.error({ code: (err as { code?: string }).code }, 'Email could not be sent');
      return false;
    }
  }
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function message(to: string, subject: string, lines: string[], button: string, url: string, note: string): Mail {
  return {
    to, subject,
    text: [...lines, `${button}: ${url}`, note, 'RiveCoreHealth'].join('\n\n'),
    html: `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#f5f7f8;color:#17212b;font:16px/1.5 Arial,sans-serif">
<div style="max-width:520px;margin:auto;padding:32px;background:#fff;border-radius:10px">
<h1 style="margin:0 0 16px;font-size:20px">${escape(subject)}</h1>${lines.map((l) => `<p>${escape(l)}</p>`).join('')}
<p style="margin:24px 0"><a href="${escape(url)}" style="display:inline-block;padding:12px 20px;border-radius:6px;background:#0f766e;color:#fff;font-weight:bold;text-decoration:none">${escape(button)}</a></p>
<p style="color:#4d5b67;font-size:14px">${escape(note)}</p></div></body></html>`,
  };
}

export const invitationMail = (to: string, name: string, organisation: string, url: string) =>
  message(to, `You are invited to ${organisation}`, [`Hello ${name},`, `Your ${organisation} account on RiveCoreHealth is ready. Choose a password to start.`],
    'Accept the invitation', url, 'The link works once and for 7 days. If you did not expect this email, you can ignore it.');

export const passwordResetMail = (to: string, name: string, url: string) =>
  message(to, 'Choose a new password', [`Hello ${name},`, 'Someone, probably you, asked to reset your RiveCoreHealth password.'],
    'Choose a new password', url, 'The link works once and for 30 minutes. If it was not you, ignore this email: your password stays the same.');
