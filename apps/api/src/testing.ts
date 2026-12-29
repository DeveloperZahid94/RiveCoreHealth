import { generateKeyPairSync, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { pino } from 'pino';
import { createApp } from './app';
import { SecretBox } from './common/security/secrets';
import { TokenService } from './common/security/tokens';
import { loadEnv } from './config/env';
import type { Database } from './infrastructure/database/db';
import { DiskFileStore } from './infrastructure/files/file-store';
import { LiveUpdates } from './infrastructure/live/live-updates';
import type { Mail } from './infrastructure/mail/mailer';
import { ClinicMessenger } from './infrastructure/messages/clinic-messenger';

/** Test helper: the real app on a random port, with throwaway keys. */
export async function startApp(db: Database, settings: NodeJS.ProcessEnv = {}, fetcher?: typeof fetch) {
  const pem = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const env = loadEnv({
    NODE_ENV: 'test', DATABASE_URL: 'postgresql://unused', CORS_ORIGINS: 'http://localhost:4300',
    JWT_PRIVATE_KEY: pem.privateKey, JWT_PUBLIC_KEY: pem.publicKey, BUILD_NUMBER: '7',
    APP_URL: 'http://localhost:4300', SMTP_URL: 'smtp://unused', MAIL_FROM: 'test', DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    ...settings,
  });
  const tokens = await TokenService.create(pem.privateKey, pem.publicKey);
  const log: string[] = [];
  const mails: Mail[] = [];
  const mailer = { send: async (mail: Mail) => mails.push(mail) > 0 };
  const live = new LiveUpdates();
  const box = new SecretBox(env.DATA_ENCRYPTION_KEY), logger = pino({ level: 'info' }, { write: (line) => void log.push(line) });
  // Without a `fetcher` no test can reach a real message service.
  const messages = new ClinicMessenger({ db, box, mailer, logger, production: false, fetcher: fetcher ?? (() => Promise.reject(new Error('No service in tests'))) });
  const app = createApp({ env, db, tokens, mailer, messages, live, box, files: new DiskFileStore(env.FILES_DIR), logger });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    app, tokens, log, mails, live, mailer, messages,
    request: (method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) =>
      fetch(base + path, {
        method,
        headers: { origin: 'http://localhost:4300', 'x-rivecore-client': '1', ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' }) },
        body: body === undefined ? undefined : typeof body === 'string' ? body : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
      }),
    close: () => (live.close(), new Promise((r) => server.close(r))),
  };
}
