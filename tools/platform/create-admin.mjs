#!/usr/bin/env node
/**
 * Invites the first Super Admin. Later ones are invited in the console.
 *
 *   npm run admin:create -- --email you@example.com --name "Your Name"
 *
 * Connects with DATABASE_MIGRATION_URL and prints a link that works once, for 7 days.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';

const envFile = join(resolve(import.meta.dirname, '..', '..'), '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const { email, name } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' } } }).values;
if (!email || !name) {
  console.error('Usage: npm run admin:create -- --email you@example.com --name "Your Name"');
  process.exit(1);
}

const token = randomBytes(32).toString('base64url');
const db = new pg.Client({ connectionString: process.env.DATABASE_MIGRATION_URL });
await db.connect();
try {
  await db.query(`SELECT auth.create_admin($1, $2, 'super_admin', $3)`, [email, name, createHash('sha256').update(token).digest()]);
  const app = process.env.APP_URL ?? 'http://localhost:4300';
  console.log(`Open this link to choose a password and set up two-step sign-in:\n${app}/platform/set-password#${token}`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
