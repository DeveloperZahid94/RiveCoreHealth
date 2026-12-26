#!/usr/bin/env node
/**
 * Runs db/tests/T*.sql, in parallel. Each connects as the owner to create fixtures, then
 * switches to rivecore_app (the API's role) for its checks, and rolls back.
 * Also enforces rule T-6: every app and portal function is called in a test.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';

const root = resolve(import.meta.dirname, '..', '..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const connectionString = process.env.DATABASE_MIGRATION_URL;
if (!connectionString) throw new Error('DATABASE_MIGRATION_URL is not set (run: npm run setup)');

const dir = join(root, 'db/tests');
const tests = readdirSync(dir)
  .filter((f) => /^T\d{3}__.+\.sql$/.test(f))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(dir, name), 'utf8') }));

async function run({ name, sql }) {
  const client = new pg.Client({ connectionString });
  let passed = false;
  client.on('notice', (n) => (passed ||= n.message.includes('ALL CHECKS PASSED')));
  await client.connect();
  try {
    await client.query(sql);
    if (!passed) throw new Error('did not report success');
    console.log(`PASS  ${name}`);
    return true;
  } catch (e) {
    console.error(`FAIL  ${name}: ${e.message}`);
    return false;
  } finally {
    await client.end();
  }
}

async function coverage() {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const { rows } = await client.query(
      `SELECT DISTINCT n.nspname || '.' || p.proname AS fn FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname IN ('app', 'portal') ORDER BY 1`,
    );
    const all = tests.map((t) => t.sql).join('\n');
    const missing = rows.map((r) => r.fn).filter((fn) => !all.includes(`${fn}(`));
    if (missing.length) console.error(`FAIL  T-6: no test calls ${missing.join(', ')}`);
    else console.log(`PASS  T-6: all ${rows.length} app/portal functions are called in a test`);
    return missing.length === 0;
  } finally {
    await client.end();
  }
}

const results = await Promise.all([...tests.map(run), coverage()]);
process.exit(results.every(Boolean) ? 0 : 1);
