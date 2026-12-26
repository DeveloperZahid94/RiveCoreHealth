import { generateKeyPairSync } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { pino } from 'pino';
import { createApp } from './app';
import { TokenService } from './common/security/tokens';
import { loadEnv } from './config/env';
import type { Database } from './infrastructure/database/db';

/** Test helper: the real app on a random port, with throwaway keys. */
export async function startApp(db: Database) {
  const pem = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const env = loadEnv({
    NODE_ENV: 'test', DATABASE_URL: 'postgresql://unused', CORS_ORIGINS: 'http://localhost:4300',
    JWT_PRIVATE_KEY: pem.privateKey, JWT_PUBLIC_KEY: pem.publicKey, BUILD_NUMBER: '7',
  });
  const tokens = await TokenService.create(pem.privateKey, pem.publicKey);
  const log: string[] = [];
  const app = createApp({ env, db, tokens, logger: pino({ level: 'info' }, { write: (line) => void log.push(line) }) });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    app, tokens, log,
    request: (method: string, path: string, token?: string, body?: unknown) =>
      fetch(base + path, {
        method,
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      }),
    close: () => new Promise((r) => server.close(r)),
  };
}
