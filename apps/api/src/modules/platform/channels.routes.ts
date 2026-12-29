import { type Request, Router } from 'express';
import { type Channel, CHANNELS, type ChannelTest, channelsSchema, channelTestSchema, emailChannelSchema, whatsappChannelSchema } from '@rivecore/contracts';
import { z } from 'zod';
import { AppError } from '../../common/errors';
import { idParam } from '../../common/http';
import { ownIdentity, platformContext } from '../../common/middleware/authenticate';
import { limiter } from '../../common/rate-limit';
import type { SecretBox } from '../../common/security/secrets';
import type { Call, Database } from '../../infrastructure/database/db';
import { testMail } from '../../infrastructure/mail/mailer';
import { type ClinicMessenger, sealOwner, type StoredChannel } from '../../infrastructure/messages/clinic-messenger';

/** The email and WhatsApp service of a clinic. A key goes in and never comes out again. */
export function channelRoutes(db: Database, box: SecretBox, messages: ClinicMessenger, production: boolean) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'plat'>) => Promise<T>) => db.platform(platformContext(req), work);
  const tests = limiter({ windowMinutes: 15, limit: production ? 20 : 500, message: 'Many tests at once. Please wait a few minutes.', key: (req) => ownIdentity(req, 'platform').subject });
  const save = async (req: Request, channel: Channel, provider: string, version: number | null, secret: string | null, rest: { enabled: boolean; signInCodes?: boolean; config: object }) => {
    const id = idParam(req);
    await run(req, (call) => call('plat.channel_save', id, channel, version, { provider, ...rest }, secret && box.encrypt(secret, sealOwner(id, channel)), secret && secret.length >= 12 ? secret.slice(-4) : null));
  };

  router.get('/clinics/:id/channels', async (req, res) => {
    const id = idParam(req);
    res.json(channelsSchema.parse(await run(req, (call) => call('plat.channels_get', id))));
  });
  router.put('/clinics/:id/channels/email', async (req, res) => {
    const { version, provider, enabled, signInCodes, secret, ...config } = emailChannelSchema.parse(req.body);
    await save(req, 'email', provider, version, provider === 'platform' ? null : secret, { enabled, signInCodes, config });
    res.status(204).end();
  });
  router.put('/clinics/:id/channels/whatsapp', async (req, res) => {
    const { version, provider, enabled, secret, ...config } = whatsappChannelSchema.parse(req.body);
    await save(req, 'whatsapp', provider, version, secret, { enabled, config });
    res.status(204).end();
  });
  router.post('/clinics/:id/channels/:channel/test', tests, async (req, res) => {
    const id = idParam(req), channel = String(req.params['channel']) as Channel;
    if (!CHANNELS.includes(channel)) throw AppError.notFound();
    const { to, kind } = channelTestSchema.parse(req.body);
    if (channel === 'email' && !z.email().safeParse(to).success) {
      const message = 'Enter an email address';
      throw new AppError(400, 'invalid_input', message, [{ path: 'to', message }]);
    }
    const c = await run(req, (call) => call<StoredChannel & { clinic: string }>('plat.channel_open', id, channel));
    const sent = channel === 'email' ? await messages.testMail(id, c.clinic, c, testMail(to, c.clinic))
      : await messages.testWhatsapp(id, c, to, kind, kind === 'recall' ? [c.clinic, '+1 555 010 0000'] : [c.clinic, 'Monday, 4 January 2027, 09:00', '+1 555 010 0000']);
    res.json((sent.ok ? { sent: true } : { sent: false, error: sent.error, ...(sent.detail ? { detail: sent.detail } : {}) }) satisfies ChannelTest);
  });
  return router;
}
