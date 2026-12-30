import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pino } from 'pino';
import { createApp } from './app';
import { SecretBox } from './common/security/secrets';
import { TokenService } from './common/security/tokens';
import { loadEnv } from './config/env';
import { Database } from './infrastructure/database/db';
import { DiskFileStore } from './infrastructure/files/file-store';
import { LiveUpdates } from './infrastructure/live/live-updates';
import { SmtpMailer } from './infrastructure/mail/mailer';
import { RetryingMailer } from './infrastructure/mail/retrying-mailer';
import { ClinicMessenger } from './infrastructure/messages/clinic-messenger';
import { Worker } from './worker';

async function main() {
  const envFile = resolve(process.cwd(), '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const env = loadEnv();
  const logger = pino({
    level: env.LOG_LEVEL,
    ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
  });
  const db = new Database(env.DATABASE_URL, (err) => logger.warn({ reason: err.message }, 'Idle database connection lost'));
  const tokens = await TokenService.create(env.JWT_PRIVATE_KEY, env.JWT_PUBLIC_KEY);
  const box = new SecretBox(env.DATA_ENCRYPTION_KEY), files = new DiskFileStore(env.FILES_DIR), live = new LiveUpdates();
  const mailer = new RetryingMailer(new SmtpMailer(env.SMTP_URL, env.MAIL_FROM, logger, env.NODE_ENV === 'production' && env.SMTP_TLS === 'on'), db, box);
  const messages = new ClinicMessenger({ db, box, mailer, logger, production: env.NODE_ENV === 'production' });
  const worker = new Worker({ db, mailer, messages, files, backupsDir: env.BACKUPS_DIR, live, appUrl: env.APP_URL, logger });
  worker.start();
  const server = createApp({ env, db, tokens, mailer, messages, files, box, live, logger }).listen(env.API_PORT, (err?: Error) => {
    if (err) throw err;
    logger.info(`RiveCoreHealth API listening on :${env.API_PORT}`);
  });

  const shutdown = (signal: string) => {
    logger.info(`${signal} received, shutting down`);
    setTimeout(() => process.exit(1), 10_000).unref();
    const stopped = worker.stop();
    live.close(); // open streams would keep the server waiting
    server.close(() => void stopped.then(() => db.close()).then(() => process.exit(0)));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
