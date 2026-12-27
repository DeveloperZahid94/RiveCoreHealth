import { randomUUID } from 'node:crypto';
import type { SecretBox } from '../../common/security/secrets';
import type { Database } from '../database/db';
import type { Mail, Mailer } from './mailer';

const META = { requestId: 'mail' };

/** Sends at once. What the mail server does not take is kept, encrypted because of the link in it, and tried again while the link works. */
export class RetryingMailer implements Mailer {
  constructor(private readonly mailer: Mailer, private readonly db: Database, private readonly box: SecretBox) {}

  async send(mail: Mail): Promise<boolean> {
    if (await this.mailer.send(mail)) return true;
    if (mail.validMinutes) {
      const id = randomUUID();
      await this.db.system(META, (call) => call('sys.mail_retry_add', id, this.box.encrypt(JSON.stringify(mail), id), mail.validMinutes)).catch(() => undefined);
    }
    return false;
  }
  /** Everything that is due. */
  async retry(): Promise<void> {
    for (;;) {
      const next = await this.db.system(META, (call) => call<{ id: string; sealed: string } | null>('sys.mail_retry_claim'));
      if (!next) return;
      const mail = this.unseal(next);
      // Not readable any more (the key was changed): nothing left to try.
      if (!mail || (await this.mailer.send(mail))) await this.db.system(META, (call) => call('sys.mail_retry_sent', next.id));
    }
  }
  private unseal({ id, sealed }: { id: string; sealed: string }): Mail | null {
    try {
      return JSON.parse(this.box.decrypt(sealed, id)) as Mail;
    } catch {
      return null;
    }
  }
}
