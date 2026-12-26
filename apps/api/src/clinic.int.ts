import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { removeTestData } from '../../../tools/db/test-data.mjs';
import { Database } from './infrastructure/database/db';
import { startApp } from './testing';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** HTTP -> token -> function -> RLS, end to end, with two clinics. Leaves nothing behind. */
const owner = new pg.Client({ connectionString: process.env['DATABASE_MIGRATION_URL'] });
// Two connections for many requests: contexts must not leak through the pool.
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 2);
const clinics = ['a', 'b'].map((k) => ({ slug: `test-${k}-${randomUUID().slice(0, 8)}`, tenantId: randomUUID(), userId: randomUUID(), branchId: randomUUID() }));
const [a, b] = clinics;
let t: Awaited<ReturnType<typeof startApp>>;
let tokenA: string, tokenB: string;

beforeAll(async () => {
  await owner.connect();
  for (const c of clinics) {
    await owner.query(`INSERT INTO core.tenants (id, name, slug, plan_code, currency) VALUES ($1, $2, $2, 'starter', 'USD')`, [c.tenantId, c.slug]);
    await owner.query(`INSERT INTO core.branches (id, tenant_id, name, timezone) VALUES ($1, $2, 'Main', 'UTC')`, [c.branchId, c.tenantId]);
    await owner.query(`INSERT INTO core.users (id, tenant_id, email, full_name, status) VALUES ($1, $2, $3, 'Owner', 'active')`, [c.userId, c.tenantId, `${c.slug}@example.test`]);
    await owner.query(`INSERT INTO core.user_roles VALUES ($1, $2, 'owner')`, [c.tenantId, c.userId]);
  }
  const { rows } = await owner.query(
    `WITH a AS (INSERT INTO auth.accounts (user_id) SELECT unnest($1::uuid[]) RETURNING id, user_id)
     INSERT INTO auth.sessions (account_id, expires_at, ends_at) SELECT id, now() + interval '1 hour', now() + interval '1 hour' FROM a ORDER BY array_position($1, user_id) RETURNING id`,
    [clinics.map((c) => c.userId)]);
  const sessions = rows.map((r) => r.id);
  t = await startApp(db);
  [tokenA, tokenB] = await Promise.all(clinics.map((c, i) => t.tokens.sign('staff', { ...c, sessionId: sessions[i] })));
});
afterAll(async () => {
  await Promise.all([owner.end(), t?.close(), db.close()]);
  await removeTestData(process.env['DATABASE_MIGRATION_URL'] as string);
});

it('gives each clinic its own data, also under load on shared connections', async () => {
  await Promise.all(
    Array.from({ length: 60 }, async (_, i) => {
      const mine = clinics[i % 2];
      const token = i % 2 ? tokenB : tokenA;
      const [clinic, branches] = await Promise.all(['clinic', 'branches'].map(async (p) => (await t.request('GET', `/api/v1/staff/${p}`, token)).json()));
      expect([clinic.slug, branches.map((x: { id: string }) => x.id)]).toEqual([mine.slug, [mine.branchId]]);
    }),
  );
});

it("answers 'not found' for another clinic's branch, and ignores a tenant id in the body", async () => {
  const res = await t.request('PUT', `/api/v1/staff/branches/${b.branchId}`, tokenA, { name: 'Hacked', timezone: 'UTC', version: 1, tenantId: b.tenantId });
  expect([res.status, (await res.json()).error.code]).toEqual([404, 'not_found']);
});

it('maps database errors to stable codes', async () => {
  const stale = await t.request('PUT', `/api/v1/staff/branches/${a.branchId}`, tokenA, { name: 'Main', timezone: 'UTC', version: 9 });
  expect([stale.status, (await stale.json()).error.code]).toEqual([409, 'version_conflict']);
  const limit = await t.request('POST', '/api/v1/staff/branches', tokenA, { name: 'Second', timezone: 'UTC' });
  expect([limit.status, (await limit.json()).error.code]).toEqual([403, 'plan_limit']);
});

it('refuses functions outside the realm and anything that is not a function name', async () => {
  const ctx = { ...a, requestId: 'x' };
  await expect(db.tenant(ctx, (call) => call('sys.anything' as 'app.x'))).rejects.toThrow('Invalid function name');
  await expect(db.tenant(ctx, (call) => call('app.x(); DROP TABLE core.users; --'))).rejects.toThrow('Invalid function name');
});
