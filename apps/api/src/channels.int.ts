import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { addTestClinic, removeTestData, TEST_SLUG, TEST_TEAM } from '../../../tools/db/test-data.mjs';
import { hashToken, newToken } from './common/security/secrets';
import { Database } from './infrastructure/database/db';
import { startApp } from './testing';

const root = resolve(import.meta.dirname, '../../..'), envFile = join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** The console sets up the services of a clinic; codes then go out through them. The services themselves are played here. */
const owning = process.env['DATABASE_MIGRATION_URL'] as string, run = randomUUID().slice(0, 8), PASSWORD = 'copper lantern drift', KEY = 'xkeysib-very-secret-1234';
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 6), sql = new pg.Client({ connectionString: owning });
const asked: { url: string; headers: Record<string, string>; body: string }[] = [];
let status = 201, t: Awaited<ReturnType<typeof startApp>>, root1: string, helper: string, clinic: string, owner: string;
const service = (async (url: string, init: RequestInit) => {
  asked.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
  return new Response(JSON.stringify(status < 300 ? { messageId: '1' } : { message: 'Key not found' }), { status });
}) as unknown as typeof fetch;

const call = async (as: string | undefined, method: string, path: string, body?: unknown) => {
  const res = await t.request(method, `/api/v1/${path}`, as, body), text = await res.text();
  return { status: res.status, text, body: text ? JSON.parse(text) : null };
};
const code = async (from: () => string) => {
  let found = '';
  await vi.waitFor(() => { found = (/(\d{3}) (\d{3})/.exec(from()) ?? []).slice(1).join(''); expect(found).toHaveLength(6); });
  return found;
};
/** The half minute between two codes is over. */
const later = () => sql.query(`UPDATE auth.sign_in_codes SET created_at = created_at - interval '1 minute'`);

beforeAll(async () => {
  await sql.connect();
  t = await startApp(db, { PLATFORM_TWO_STEP: 'off' }, service);
  const enter = async (realm: string, token: string) => (await call(undefined, 'POST', `auth/${realm}/set-password`, { token, password: PASSWORD })).body.session.accessToken as string;
  const admin = async (name: string, role: string) => {
    const token = newToken();
    await sql.query('SELECT auth.create_admin($1, $2, $3, $4)', [`${name}-${run}${TEST_TEAM}`, name, role, hashToken(token)]);
    return enter('platform', token);
  };
  [root1, helper] = [await admin('root', 'super_admin'), await admin('helper', 'support')];
  await enter('staff', await addTestClinic(owning, { run }));
  ({ id: clinic, email: owner } = (await sql.query('SELECT t.id, u.email FROM core.tenants t JOIN core.users u ON u.tenant_id = t.id WHERE t.slug = $1', [`${TEST_SLUG}${run}`])).rows[0]);
});
afterAll(async () => {
  await sql.end();
  await t.close();
  await db.close();
  await removeTestData(owning);
});

const email = { version: null as number | null, provider: 'brevo', enabled: true, signInCodes: true, fromName: 'Smile', fromEmail: 'hello@smile.test', secret: KEY as string | null };

it('signs staff in with a code by email, and says nothing about unknown addresses', async () => {
  const ask = (address: string) => call(undefined, 'POST', 'auth/staff/email-code', { email: address });
  expect((await ask(`nobody-${run}@example.test`)).status).toBe(202);
  expect((await ask(owner.toUpperCase())).status).toBe(202);
  const six = await code(() => t.mails.at(-1)?.text ?? '');
  expect(t.mails.map((m) => m.to)).toEqual([owner]);
  const enter = (address: string, digits: string) => call(undefined, 'POST', 'auth/staff/email-sign-in', { email: address, code: digits });
  const wrong = await enter(owner, six === '000000' ? '000001' : '000000'), unknown = await enter(`nobody-${run}@example.test`, six);
  expect([wrong.status, wrong.body.error.code, wrong.body.error.message]).toEqual([unknown.status, unknown.body.error.code, unknown.body.error.message]);
  const inside = await enter(owner, `${six.slice(0, 3)} ${six.slice(3)}`);
  expect(inside.body.step).toBe('signed_in');
  expect((await call(inside.body.session.accessToken, 'GET', 'staff/clinic')).body.user.email).toBe(owner);
  expect((await enter(owner, six)).status).toBe(400); // once
  expect((await call(undefined, 'POST', 'auth/platform/email-code', { email: owner })).status).toBe(404); // staff only
});

it('keeps the key of a service, and never shows it', async () => {
  const at = `platform/clinics/${clinic}/channels`;
  expect((await call(root1, 'GET', at)).body.email).toMatchObject({ provider: 'platform', enabled: true, version: null });
  expect((await call(helper, 'PUT', `${at}/email`, email)).status).toBe(403);
  const missing = await call(root1, 'PUT', `${at}/email`, { ...email, fromEmail: '' });
  expect(missing.body.error.details[0].path).toBe('fromEmail');
  expect((await call(root1, 'PUT', `${at}/email`, { ...email, secret: null })).body.error.code).toBe('secret_required');
  expect((await call(root1, 'PUT', `${at}/email`, email)).status).toBe(204);
  const seen = await call(root1, 'GET', at);
  expect(seen.body.email).toMatchObject({ provider: 'brevo', saved: true, hint: '1234', version: 1, config: { fromEmail: 'hello@smile.test' } });
  expect(seen.text + t.log.join()).not.toContain('very-secret');
  const { rows } = await sql.query('SELECT row_to_json(c)::text AS all FROM core.message_channels c WHERE tenant_id = $1', [clinic]);
  expect(rows[0].all).not.toContain('very-secret');
});

it('tests what is saved, and tells in the words of the service what is wrong', async () => {
  const test = (channel: string, body: unknown) => call(root1, 'POST', `platform/clinics/${clinic}/channels/${channel}/test`, body);
  asked.length = 0;
  expect((await test('email', { to: 'rita@example.test' })).body).toEqual({ sent: true });
  expect(asked[0]).toMatchObject({ url: 'https://api.brevo.com/v3/smtp/email', headers: { 'api-key': KEY } });
  status = 401;
  expect((await test('email', { to: 'rita@example.test' })).body).toEqual({ sent: false, error: 'key_refused', detail: 'Key not found' });
  status = 201;
  expect((await test('email', { to: 'no address' })).status).toBe(400);
  expect((await test('fax', { to: 'rita@example.test' })).status).toBe(404);
  expect((await test('whatsapp', { to: '+15550001111' })).body.error.code).toBe('channel_missing');
});

it('sends the codes of the clinic through its own service, and through the platform when that fails', async () => {
  asked.length = 0;
  await later();
  await call(undefined, 'POST', 'auth/staff/email-code', { email: owner });
  await code(() => asked.at(-1)?.body ?? '');
  const mails = t.mails.length;
  status = 401;
  await later();
  await call(undefined, 'POST', 'auth/staff/email-code', { email: owner });
  await vi.waitFor(() => expect(t.mails).toHaveLength(mails + 1));
  await vi.waitFor(async () => expect((await call(root1, 'GET', `platform/clinics/${clinic}/channels`)).body.email.error).toBe('key_refused'));
  status = 201;
  expect(t.log.join()).not.toContain(owner);
});

it('sets up WhatsApp with its templates', async () => {
  const at = `platform/clinics/${clinic}/channels/whatsapp`;
  const input = { version: null, provider: 'meta', enabled: true, country: '91', sender: '1234567890', secret: 'meta-token-abcdefgh', templates: {} };
  expect((await call(root1, 'PUT', at, input)).body.error.details[0].path).toBe('templates');
  expect((await call(root1, 'PUT', at, { ...input, templates: { booked: { name: 'Visit Booked', language: 'en' } } })).body.error.details[0].path).toBe('booked');
  expect((await call(root1, 'PUT', at, { ...input, templates: { booked: { name: 'visit_booked', language: 'en' } } })).status).toBe(204);
  asked.length = 0;
  expect((await call(root1, 'POST', `${at}/test`, { to: '98765 43210' })).body).toEqual({ sent: true });
  expect(asked[0].body).toContain('+919876543210');
  expect((await call(root1, 'POST', `${at}/test`, { to: '98765 43210', kind: 'moved' })).body).toMatchObject({ sent: false, error: 'not_set_up' });
});
