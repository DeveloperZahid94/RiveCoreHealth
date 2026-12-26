import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pino } from 'pino';
import { createApp } from './app';
import { TokenService } from './common/security/tokens';
import { loadEnv } from './config/env';
import { Database } from './infrastructure/database/db';
import { DiskFileStore } from './infrastructure/files/file-store';
import { SmtpMailer } from './infrastructure/mail/mailer';

async function main() {
  const envFile = resolve(process.cwd(), '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const env = loadEnv();
  const logger = pino({
    level: env.LOG_LEVEL,
    ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
  });
  if (env.NODE_ENV === 'production' && env.PLATFORM_TWO_STEP === 'off') logger.warn('PLATFORM_TWO_STEP is off: a password alone opens the Super Admin console');
  const db = new Database(env.DATABASE_URL, (err) => logger.warn({ reason: err.message }, 'Idle database connection lost'));
  const tokens = await TokenService.create(env.JWT_PRIVATE_KEY, env.JWT_PUBLIC_KEY);
  const server = createApp({ env, db, tokens, mailer: new SmtpMailer(env.SMTP_URL, env.MAIL_FROM, logger), files: new DiskFileStore(env.FILES_DIR), logger }).listen(env.API_PORT, (err?: Error) => {
    if (err) throw err;
    logger.info(`RiveCoreHealth API listening on :${env.API_PORT}`);
  });

  const shutdown = (signal: string) => {
    logger.info(`${signal} received, shutting down`);
    setTimeout(() => process.exit(1), 10_000).unref();
    server.close(() => void db.close().then(() => process.exit(0)));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
