import type { Logger } from 'pino';
import type { Channel, EmailConfig, PatientMessage, WhatsappConfig } from '@rivecore/contracts';
import { internationalPhone } from '@rivecore/domain';
import type { SecretBox } from '../../common/security/secrets';
import type { Database } from '../database/db';
import type { Mail, Mailer } from '../mail/mailer';
import { type EmailAccount, type Outcome, sendEmail, sendWhatsapp, type WhatsappAccount } from './senders';

/** As stored: the key is sealed for one clinic and one channel, so a copied row is useless elsewhere. */
export interface StoredChannel { provider: string; config: Record<string, unknown>; sealed: string | null }
export const sealOwner = (tenantId: string, channel: Channel) => `${tenantId}:${channel}`;
const META = { requestId: 'messages' };

export interface MessengerDeps { db: Database; box: SecretBox; /** The platform's own mail server. */ mailer: Mailer; logger: Logger; production: boolean; fetcher?: typeof fetch }

/** Sends for a clinic, with the services the Super Admin set up for it (docs 2.12). */
export class ClinicMessenger {
  constructor(private readonly d: MessengerDeps) {}

  /** With the clinic's own service. If that fails the platform's server takes it, so a wrong key never costs a patient a message. */
  async mail(tenantId: string, mail: Mail): Promise<boolean> {
    const channel = await this.channel(tenantId, 'email');
    if (!channel) return this.d.mailer.send(mail);
    if (channel.provider === 'platform') return this.d.mailer.send({ ...mail, ...sender(channel.config as Partial<EmailConfig>) });
    const sent = await this.withService(tenantId, channel, mail, null);
    await this.report(tenantId, 'email', sent);
    return sent.ok || this.d.mailer.send(mail);
  }

  async whatsapp(tenantId: string, phone: string, kind: PatientMessage, values: string[]): Promise<Outcome> {
    const channel = await this.channel(tenantId, 'whatsapp');
    if (!channel) return { ok: false, error: 'not_set_up', final: true };
    const sent = await this.template(tenantId, channel, phone, kind, values);
    // A number without WhatsApp says nothing about the service.
    if (sent.ok || sent.error !== 'bad_number') await this.report(tenantId, 'whatsapp', sent);
    return sent;
  }

  /** From the console: as saved, with no second way out, so it shows what really happens. */
  async testMail(tenantId: string, clinic: string, channel: StoredChannel, mail: Mail): Promise<Outcome> {
    if (channel.provider !== 'platform') return this.withService(tenantId, channel, mail, clinic);
    return (await this.d.mailer.send({ ...mail, ...sender(channel.config as Partial<EmailConfig>) })) ? { ok: true } : { ok: false, error: 'service_down' };
  }
  testWhatsapp = (tenantId: string, channel: StoredChannel, phone: string, kind: PatientMessage, values: string[]) => this.template(tenantId, channel, phone, kind, values);

  private async withService(tenantId: string, { provider, config, sealed }: StoredChannel, mail: Mail, clinic: string | null): Promise<Outcome> {
    const secret = this.open(tenantId, 'email', sealed);
    if (secret === undefined) return { ok: false, error: 'key_unreadable' };
    return sendEmail({ provider: provider as EmailAccount['provider'], config: config as unknown as EmailConfig, secret, clinic }, mail, this.d.production, this.d.fetcher);
  }
  private async template(tenantId: string, { provider, config, sealed }: StoredChannel, phone: string, kind: PatientMessage, values: string[]): Promise<Outcome> {
    const c = config as unknown as WhatsappConfig, secret = this.open(tenantId, 'whatsapp', sealed), to = internationalPhone(phone, c.country), t = c.templates[kind];
    if (!secret) return { ok: false, error: 'key_unreadable' };
    if (!t) return { ok: false, error: 'not_set_up', final: true };
    if (!to) return { ok: false, error: 'bad_number', final: true };
    return sendWhatsapp({ provider: provider as WhatsappAccount['provider'], config: c, secret }, to, t, values, this.d.fetcher);
  }
  /** undefined: not readable any more, because DATA_ENCRYPTION_KEY changed. */
  private open(tenantId: string, channel: Channel, sealed: string | null): string | null | undefined {
    if (!sealed) return null;
    try {
      return this.d.box.decrypt(sealed, sealOwner(tenantId, channel));
    } catch {
      return undefined;
    }
  }
  private channel = (tenantId: string, channel: Channel) => this.d.db.system(META, (call) => call<StoredChannel | null>('sys.channel_get', tenantId, channel)).catch(() => null);
  private async report(tenantId: string, channel: Channel, sent: Outcome): Promise<void> {
    if (!sent.ok) this.d.logger.warn({ channel, tenantId, error: sent.error }, 'A clinic\'s message service refused a message');
    await this.d.db.system(META, (call) => call('sys.channel_result', tenantId, channel, sent.ok ? null : sent.error)).catch(() => undefined);
  }
}
/** From the platform's address, with the clinic's name in front and its own address for answers. */
const sender = ({ fromName, replyTo }: Partial<EmailConfig>): Pick<Mail, 'fromName' | 'replyTo'> => ({ ...(fromName ? { fromName } : {}), ...(replyTo ? { replyTo } : {}) });
