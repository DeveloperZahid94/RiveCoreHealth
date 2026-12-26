#!/usr/bin/env node
/**
 * Creates a ready-to-use local .env from .env.example:
 *   - random database passwords (superuser, owner, app role)
 *   - a fresh Ed25519 key pair for access tokens
 *
 *   npm run setup                 (an existing .env only gets the settings it lacks)
 *   npm run setup -- --force      (replace it; you must then recreate the database volume)
 *   npm run setup -- --out <file> (write somewhere else, e.g. for testing)
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dirname, '..', '..');
const { values } = parseArgs({ options: { force: { type: 'boolean' }, out: { type: 'string' } } });
const target = values.out ? resolve(values.out) : join(root, '.env');

const secret = () => randomBytes(24).toString('base64url');
const pg = { su: secret(), owner: secret(), app: secret() };
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const oneLine = (pem) => pem.trim().replace(/\n/g, '\\n');

const values_ = {
  POSTGRES_SUPERUSER_PASSWORD: pg.su,
  RIVECORE_OWNER_PASSWORD: pg.owner,
  RIVECORE_APP_PASSWORD: pg.app,
  DATABASE_MIGRATION_URL: `postgresql://rivecore_owner:${pg.owner}@localhost:5434/rivecore`,
  DATABASE_URL: `postgresql://rivecore_app:${pg.app}@localhost:5434/rivecore`,
  DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  JWT_PRIVATE_KEY: `"${oneLine(privateKey.export({ type: 'pkcs8', format: 'pem' }))}"`,
  JWT_PUBLIC_KEY: `"${oneLine(publicKey.export({ type: 'spki', format: 'pem' }))}"`,
};

const template = readFileSync(join(root, '.env.example'), 'utf8');
const out = template
  .split(/\r?\n/)
  .map((line) => {
    const m = /^([A-Z_]+)=/.exec(line);
    return m && m[1] in values_ ? `${m[1]}=${values_[m[1]]}` : line;
  })
  .join('\n');

if (existsSync(target) && !values.force && !values.out) {
  // Never touches a value that is there: only adds settings introduced since.
  const current = readFileSync(target, 'utf8');
  const has = new Set([...current.matchAll(/^([A-Z_]+)=/gm)].map((m) => m[1]));
  const missing = out.split('\n').filter((l) => /^[A-Z_]+=/.test(l) && !has.has(l.split('=')[0]));
  if (missing.length) writeFileSync(target, `${current.trimEnd()}\n\n# Added by npm run setup\n${missing.join('\n')}\n`, { mode: 0o600 });
  console.log(missing.length ? `Added to .env: ${missing.map((l) => l.split('=')[0]).join(', ')}` : '.env is complete: nothing changed.');
  process.exit(0);
}

writeFileSync(target, out, { mode: 0o600 });
console.log(`Created ${values.out ? target : '.env'} with random passwords and fresh keys.`);
if (values.force) {
  console.log('NOTE: database passwords changed. Recreate the local database: docker compose down -v && docker compose up -d --wait');
}
