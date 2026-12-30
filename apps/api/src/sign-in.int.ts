import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { removeTestData, TEST_SLUG, TEST_TEAM } from '../../../tools/db/test-data.mjs';
import { totpCode } from './common/security/totp';
import { Database } from './infrastructure/database/db';
import { startApp } from './testing';

const root = resolve(import.meta.dirname, '../../..');
if (existsSync(resolve(root, '.env'))) process.loadEnvFile(resolve(root, '.env'));
const ownerUrl = process.env['DATABASE_MIGRATION_URL'] as string;

/** The whole way in, over HTTP: first Super Admin, a clinic, its owner, and suspension. */
const run = randomUUID().slice(0, 8);
const PASSWORD = 'copper lantern drift';
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 4), sql = new pg.Client({ connectionString: ownerUrl });
let t: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => {
  await sql.connect();
  t = await startApp(db);
});
afterAll(async () => {
  await Promise.all([t?.close(), db.close(), sql.end()]);
  await removeTestData(ownerUrl);
});

const post = (path: string, body?: unknown, o: { token?: string; cookie?: string; method?: string } = {}) =>
  t.request(o.method ?? 'POST', `/api/v1${path}`, o.token, body ?? {}, o.cookie ? { cookie: o.cookie } : {});
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];
const tokenIn = (text: string) => /#([\w-]{43})/.exec(text)?.[1] as string;
const step = () => Math.floor(Date.now() / 30_000);

let admin: string; // access token
let clinicId: string;
const email = `olive@${TEST_SLUG}${run}.test`;

it('brings in the first Super Admin, who must set up two-step sign-in', async () => {
  const team = `root-${run}${TEST_TEAM}`;
  const out = execFileSync('node', ['tools/platform/create-admin.mjs', '--email', team, '--name', 'Root'], { cwd: root, encoding: 'utf8' });
  const link = tokenIn(out);

  expect((await post('/auth/staff/link', { token: link })).status).toBe(404); // the other realm
  const weak = await post('/auth/platform/set-password', { token: link, password: 'aaaaaaaaaaaa' });
  expect([weak.status, (await weak.json()).error.code]).toEqual([400, 'weak_password']);

  const set = await post('/auth/platform/set-password', { token: link, password: PASSWORD });
  const { step: next, challenge, setup } = await set.json();
  expect([next, set.headers.get('set-cookie')]).toEqual(['setup', null]);
  expect(setup.qr).toMatch(/^data:image\/png/);

  const wrong = await post('/auth/platform/code', { challenge, code: '000000' });
  expect([wrong.status, (await wrong.json()).error.code]).toEqual([400, 'invalid_code']);
  const done = await post('/auth/platform/code', { challenge, code: totpCode(setup.secret, step()) });
  const body = await done.json();
  expect(body.recoveryCodes).toHaveLength(10);
  expect(done.headers.get('set-cookie')).toMatch(/^rc_platform=.+Path=\/api\/v1\/auth\/platform;.*HttpOnly; SameSite=Strict/);
  admin = body.session.accessToken;
  expect(await (await t.request('GET', '/api/v1/platform/me', admin)).json()).toMatchObject({ email: team, role: 'super_admin' });

  // From now on: password, then a code. A recovery code does as well, once.
  const again = await (await post('/auth/platform/sign-in', { email: team, password: PASSWORD })).json();
  expect(again.step).toBe('code');
  expect((await post('/auth/platform/code', { challenge: again.challenge, code: totpCode(setup.secret, step()) })).status).toBe(400); // used
  const back = await post('/auth/platform/code', { challenge: again.challenge, code: body.recoveryCodes[3] });
  expect(back.status).toBe(200);
  admin = (await back.json()).session.accessToken; // the first one ended with it: one device at a time
  expect((await post('/platform/account/two-step/stop', { password: PASSWORD }, { token: admin })).status).toBe(403);
});

it('onboards a clinic; the owner accepts, signs in and stays signed in', async () => {
  const input = {
    name: `Test Dental ${run}`, slug: `${TEST_SLUG}${run}`, categories: ['dental'], planCode: 'clinic', trialDays: 14, currency: 'USD', theme: 'forest',
    branchName: 'Main', timezone: 'Asia/Karachi', ownerName: 'Olive <b>Owner</b>', ownerEmail: email,
  };
  const created = await post('/platform/clinics', input, { token: admin });
  expect(created.status).toBe(201);
  clinicId = (await created.json()).id;
  expect((await post('/platform/clinics', input, { token: admin })).status).toBe(409);

  const mail = t.mails.at(-1);
  expect(mail).toMatchObject({ to: email, subject: `You are invited to Test Dental ${run}` });
  expect(mail?.html).not.toContain('<b>Owner');
  const link = tokenIn(mail?.text as string);
  expect(await (await post('/auth/staff/link', { token: link })).json()).toMatchObject({ kind: 'invitation', email });

  const set = await post('/auth/staff/set-password', { token: link, password: PASSWORD });
  const { session } = await set.json();
  const clinic = await (await t.request('GET', '/api/v1/staff/clinic', session.accessToken)).json();
  expect(clinic).toMatchObject({ slug: `${TEST_SLUG}${run}`, theme: 'forest', status: 'trial', user: { email } });
  expect(clinic.features).toContain('pharmacy');
  expect((await t.request('GET', '/api/v1/platform/me', session.accessToken)).status).toBe(401);

  const refreshed = await post('/auth/staff/refresh', undefined, { cookie: cookieOf(set) });
  expect(refreshed.status).toBe(200);
  expect(cookieOf(refreshed)).not.toBe(cookieOf(set));
  expect((await post('/auth/platform/refresh', undefined, { cookie: cookieOf(refreshed).replace('rc_staff', 'rc_platform') })).status).toBe(204);
  // Signing out ends the access token too, at once.
  await post('/auth/staff/sign-out', undefined, { cookie: cookieOf(refreshed) });
  expect((await t.request('GET', '/api/v1/staff/clinic', session.accessToken)).status).toBe(401);
  expect(await (await post('/auth/staff/refresh', undefined, { cookie: cookieOf(refreshed) })).json()).toEqual({ ended: 'ended' });
});

it('adds a clinic whose owner starts with a temporary password', async () => {
  const mails = t.mails.length, owner = `hand-${run}@example.test`;
  const created = await post('/platform/clinics', {
    name: `Test Hand ${run}`, slug: `${TEST_SLUG}hand-${run}`, categories: ['dental'], planCode: 'clinic', trialDays: 14, currency: 'USD', theme: 'teal',
    branchName: 'Main', timezone: 'UTC', ownerName: 'Hanna Hand', ownerEmail: owner, firstSignIn: 'password',
  }, { token: admin });
  expect(created.status).toBe(201);
  const { id, temporary } = await created.json(), at = `/platform/clinics/${id}`;
  const detail = async () => (await t.request('GET', `/api/v1${at}`, admin)).json();
  const [{ id: person, status, temporaryUntil }] = (await detail()).owners;
  expect([status, Math.round((Date.parse(temporaryUntil) - Date.parse(temporary.until)) / 1000)]).toEqual(['invited', 0]);
  // Lost: a new one, which ends the first.
  const again = await (await post(`${at}/owners/${person}/temporary-password`, {}, { token: admin })).json();
  expect((await post('/auth/staff/sign-in', { email: owner, password: temporary.password })).status).toBe(401);
  const first = await (await post('/auth/staff/sign-in', { email: owner, password: again.password })).json();
  expect(first).toMatchObject({ step: 'new_password', email: owner });
  const set = await post('/auth/staff/set-password', { token: first.challenge, password: PASSWORD });
  expect((await set.json()).step).toBe('signed_in');
  // Has an own password now: the platform cannot replace it.
  expect((await post(`${at}/owners/${person}/temporary-password`, {}, { token: admin })).status).toBe(404);
  expect((await detail()).owners[0]).toMatchObject({ status: 'active', temporaryUntil: null });
  expect(t.mails).toHaveLength(mails);
  expect(t.log.join()).not.toContain(again.password);
});

it('answers the same for a wrong password, an unknown person and an unknown reset address', async () => {
  const answers = await Promise.all([email, `nobody@${run}.test`].map(async (e) => {
    const res = await post('/auth/staff/sign-in', { email: e, password: 'not the password' });
    const { code, message } = (await res.json()).error;
    return [res.status, code, message];
  }));
  expect(answers[0]).toEqual(answers[1]);
  const before = t.mails.length;
  const resets = await Promise.all([email, `nobody@${run}.test`].map(async (e) => (await post('/auth/staff/forgot-password', { email: e })).status));
  expect(resets).toEqual([202, 202]);
  await vi.waitFor(() => expect(t.mails.length).toBe(before + 1)); // sent after the answer
});

it('refuses sign-in requests from another website', async () => {
  const body = { email, password: PASSWORD };
  expect((await t.request('POST', '/api/v1/auth/staff/sign-in', undefined, body, { origin: 'https://evil.test' })).status).toBe(403);
  expect((await t.request('POST', '/api/v1/auth/staff/sign-in', undefined, body, { 'x-rivecore-client': '' })).status).toBe(403);
});

it('changes the own password and lists devices', async () => {
  const signIn = async (password: string) => (await post('/auth/staff/sign-in', { email, password })).json();
  // One device at a time: the older one learns why.
  const first = await post('/auth/staff/sign-in', { email, password: PASSWORD }), old = (await first.json()).session.accessToken, cookie = String(first.headers.get('set-cookie')).split(';')[0];
  expect((await t.request('GET', '/api/v1/staff/session', old)).status).toBe(200);
  await signIn(PASSWORD);
  await vi.waitFor(async () => expect((await t.request('GET', '/api/v1/staff/session', old)).status).toBe(401), { timeout: 12_000, interval: 500 });
  expect(await (await t.request('POST', '/api/v1/auth/staff/refresh', undefined, {}, { cookie })).json()).toEqual({ ended: 'replaced' });
  // A clinic can allow several.
  await sql.query(`UPDATE core.tenants t SET settings = settings || '{"security":{"oneDevice":false}}' FROM core.users u WHERE u.tenant_id = t.id AND u.email = $1`, [email]);
  const [one, two] = [(await signIn(PASSWORD)).session.accessToken, (await signIn(PASSWORD)).session.accessToken];
  const devices = await (await t.request('GET', '/api/v1/staff/account/sessions', one)).json();
  expect(devices.map((d: { current: boolean }) => d.current)).toEqual([true, false, false]);
  const wrong = await post('/staff/account/password', { currentPassword: 'nope', newPassword: 'velvet anchor maple' }, { token: one });
  expect((await wrong.json()).error.details[0].path).toBe('currentPassword');
  expect((await post('/staff/account/password', { currentPassword: PASSWORD, newPassword: 'velvet anchor maple' }, { token: one })).status).toBe(204);
  expect((await t.request('GET', '/api/v1/staff/clinic', one)).status).toBe(200);
  expect((await t.request('GET', '/api/v1/staff/clinic', two)).status).toBe(401);
  expect((await signIn(PASSWORD)).error.code).toBe('invalid_credentials');
}, 30_000);

it('uses up the code that stops two-step sign-in', async () => {
  const { session } = await (await post('/auth/staff/sign-in', { email, password: 'velvet anchor maple' })).json(), as = { token: session.accessToken };
  const { secret } = await (await post('/staff/account/two-step/start', { password: 'velvet anchor maple' }, as)).json(), code = totpCode(secret, step());
  const { recoveryCodes } = await (await post('/staff/account/two-step/confirm', { code }, as)).json();
  const stop = async (proof: object) => { const res = await post('/staff/account/two-step/stop', { password: 'velvet anchor maple', ...proof }, as); return res.status === 204 ? 204 : (await res.json()).error.code; };
  expect([await stop({}), await stop({ code }), await stop({ code: recoveryCodes[0] })]).toEqual(['code_required', 'invalid_code', 204]);
});

it('suspends a clinic: its data is closed on the next request, and opens again', async () => {
  const { session } = await (await post('/auth/staff/sign-in', { email, password: 'velvet anchor maple' })).json();
  const clinic = async () => {
    const res = await t.request('GET', '/api/v1/staff/clinic', session.accessToken);
    return [res.status, (await res.json()).error?.code];
  };
  expect(await clinic()).toEqual([200, undefined]);
  expect((await post(`/platform/clinics/${clinicId}/status`, { status: 'suspended', reason: 'Not paid' }, { token: admin })).status).toBe(204);
  expect(await clinic()).toEqual([403, 'tenant_suspended']);
  await post(`/platform/clinics/${clinicId}/status`, { status: 'active', reason: 'Paid' }, { token: admin });
  expect(await clinic()).toEqual([200, undefined]);
});

it('lets a Super Admin in with only a password when PLATFORM_TWO_STEP is off', async () => {
  const team = `plain-${run}${TEST_TEAM}`;
  const out = execFileSync('node', ['tools/platform/create-admin.mjs', '--email', team, '--name', 'Plain'], { cwd: root, encoding: 'utf8' });
  expect((await (await post('/auth/platform/set-password', { token: tokenIn(out), password: PASSWORD })).json()).step).toBe('setup');
  const off = await startApp(db, { PLATFORM_TWO_STEP: 'off' });
  try {
    const res = await off.request('POST', '/api/v1/auth/platform/sign-in', undefined, { email: team, password: PASSWORD });
    const { step: next, session } = await res.json();
    expect(next).toBe('signed_in');
    expect((await off.request('GET', '/api/v1/platform/me', session.accessToken)).status).toBe(200);
  } finally {
    await off.close();
  }
});

it('never logs an address, a password or a token', () => {
  const log = t.log.join('');
  expect(log).toContain('/api/v1/auth/staff/sign-in');
  for (const secret of [email, 'olive', PASSWORD, admin, 'velvet']) expect(log).not.toContain(secret);
});
