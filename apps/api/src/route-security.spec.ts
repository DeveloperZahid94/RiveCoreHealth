import { randomUUID } from 'node:crypto';
import type { Database } from './infrastructure/database/db';
import type { Realm } from './common/security/tokens';
import { startApp } from './testing';

/** Reachable without signing in. Anything else must answer 401 before touching the database (A-7). */
const PUBLIC = [
  'GET /health', 'GET /ready',
  ...['staff', 'platform'].flatMap((r) => ['sign-in', 'code', 'refresh', 'sign-out', 'forgot-password', 'link', 'set-password'].map((p) => `POST /auth/${r}/${p}`)),
  'POST /auth/staff/support', 'POST /auth/staff/email-code', 'POST /auth/staff/email-sign-in', 'GET /download/:id', // each only with its own short-lived proof
  'POST /visit/link', 'POST /visit/confirm',
  ...['code', 'sign-in', 'refresh', 'sign-out'].map((p) => `POST /auth/portal/:slug/${p}`),
  ...['', '/manifest.webmanifest', '/logo', '/practitioners/:id/photo', '/pictures/:id', '/times'].map((p) => `GET /public/clinics/:slug${p}`),
  'POST /public/clinics/:slug/hold', 'POST /public/clinics/:slug/hold/release', 'POST /public/recall-emails/get', 'POST /public/recall-emails/stop', 'POST /public/queue-screen',
];

const touched: string[] = [];
const db = new Proxy({} as Database, {
  get: (_t, method) => (...args: unknown[]) => {
    // The session check is part of signing in; every session here is open.
    if (method === 'system') return Promise.resolve(true);
    touched.push(String(method));
    void args;
    return method === 'ping' ? Promise.resolve() : Promise.reject(Object.assign(new Error('patient Jane Doe, phone +1-SECRET-PHONE'), { code: 'XX000' }));
  },
});

let t: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => void (t = await startApp(db)));
afterAll(() => t.close());
beforeEach(() => void (touched.length = 0));

const id = { tenantId: randomUUID(), userId: randomUUID(), patientAccountId: randomUUID(), codeAt: new Date().toISOString(), adminId: randomUUID(), sessionId: randomUUID() };

interface Layer { route?: { path: string; methods: Record<string, boolean> }; handle: { stack?: Layer[] }; matchers?: unknown[] }
/** Every route really registered on the app, found by walking Express's own router. */
function routes(): string[] {
  const found: string[] = [];
  const walk = (stack: Layer[], prefix: string) => {
    for (const l of stack) {
      if (l.route) for (const m of Object.keys(l.route.methods)) found.push(`${m.toUpperCase()} ${prefix}${l.route.path}`);
      else if (l.handle.stack) walk(l.handle.stack, prefix + ((l as { mount?: string }).mount ?? ''));
    }
  };
  walk((t.app as unknown as { router: { stack: Layer[] } }).router.stack, '');
  return found;
}

it('finds the routes it is meant to protect', () => {
  expect(routes()).toEqual(expect.arrayContaining([...PUBLIC, 'GET /clinic', 'PUT /branches/:id', 'PUT /settings/:section', 'POST /people', 'POST /files', 'POST /patients/search', 'GET /documents/:id/file', 'PUT /practitioners/:id/schedule', 'POST /appointments', 'GET /branches/:id/live', 'GET /encounters/:id', 'POST /encounters/:id/sign', 'POST /prescriptions/:id/issue', 'POST /invoices/:id/issue', 'POST /payments', 'POST /expenses', 'GET /expense-receipts/:id', 'POST /my/attendance/in', 'GET /shifts/:id/photo/:way', 'PUT /team/:id', 'POST /leave/:id/answer', 'GET /payslips/:id', 'POST /payroll/:id/pay', 'POST /reports/export', 'POST /stock/receipts', 'POST /stock/adjustments', 'POST /prescriptions/:id/dispense', 'POST /sales', 'GET /patients/:id/dental', 'POST /treatment-plans/:id/move', 'GET /branches/:id/online', 'POST /visits', 'GET /people/:id/records', 'GET /files/:id', 'POST /plans/:id/accept', 'POST /clinics/:id/status', 'PUT /clinics/:id/channels/email', 'POST /clinics/:id/channels/:channel/test', 'POST /logs/search', 'POST /copies', 'POST /copies/:id/download', 'POST /imports', 'POST /imports/:id/undo', 'POST /support/:id/answer', 'POST /support/:id/open', 'POST /clinics/:id/delete', 'GET /operations', 'DELETE /account/sessions/:id']));
});

describe.each(['staff', 'platform', 'portal'] as const)('the %s realm', (area) => {
  const realm: Realm = area === 'portal' ? 'patient' : area;
  it('refuses missing, forged, expired and wrong-realm tokens before the database', async () => {
    const own = await startApp(db); // thousands of requests: not on the count of the shared app
    const other = await startApp(db); // same code, different keys: a forged signature
    const tokens = [
      undefined,
      'garbage',
      await other.tokens.sign(realm, id),
      await own.tokens.sign(realm, id, -60),
      ...(await Promise.all((['staff', 'patient', 'platform'] as Realm[]).filter((r) => r !== realm).map((r) => own.tokens.sign(r, id)))),
    ];
    await other.close();
    // Express 5 does not expose mount paths, so every known path is tried under every realm.
    const paths = [...routes().filter((r) => !PUBLIC.includes(r)), 'GET /no-such-route'];
    for (const token of tokens) {
      const answers: unknown[] = [];
      // In groups: Windows refuses more than 200 connections that wait at once.
      for (let i = 0; i < paths.length; i += 100) {
        answers.push(...(await Promise.all(paths.slice(i, i + 100).map(async (r) => {
          const [method, path] = r.split(' ');
          const res = await own.request(method, `/api/v1/${area}${path.replace(/:\w+/g, randomUUID())}`, token);
          await res.arrayBuffer();
          return [r, res.status];
        }))));
      }
      expect(answers).toEqual(paths.map((r) => [r, 401]));
    }
    expect(touched).toEqual([]);
    await own.close();
  }, 60_000);
});

it('refuses a valid token whose session has ended', async () => {
  const ended = await startApp({ system: () => Promise.resolve(false) } as unknown as Database);
  const res = await ended.request('GET', '/api/v1/staff/clinic', await ended.tokens.sign('staff', id));
  expect([res.status, (await res.json()).error.code]).toEqual([401, 'session_ended']);
  await ended.close();
});

it('answers in the standard error body, without leaking internals to the client or the log', async () => {
  const token = await t.tokens.sign('staff', id);
  const res = await t.request('GET', '/api/v1/staff/branches?q=JaneDoe', token);
  expect(res.status).toBe(500);
  const body = await res.json();
  expect(body.error).toMatchObject({ code: 'internal_error', requestId: res.headers.get('x-request-id') });
  const all = JSON.stringify(body) + t.log.join('');
  expect(t.log.join('')).toContain('Unhandled error');
  for (const secret of ['Jane', 'SECRET-PHONE', token]) expect(all).not.toContain(secret);
});

it('validates input and reports the fields', async () => {
  const token = await t.tokens.sign('staff', id);
  const bad = await t.request('POST', '/api/v1/staff/branches', token, { name: 'x' });
  expect(bad.status).toBe(400);
  expect((await bad.json()).error.details.map((d: { path: string }) => d.path)).toEqual(['name', 'timezone']);
  expect((await t.request('POST', '/api/v1/staff/branches', token, '{oops')).status).toBe(400);
  expect((await t.request('PUT', '/api/v1/staff/branches/not-a-uuid', token, { name: 'Main', timezone: 'UTC', version: 1 })).status).toBe(404);
  expect(touched).toEqual([]);
});

it('sends the build number and forbids caching', async () => {
  const res = await t.request('GET', '/health');
  expect(res.headers.get('x-rivecore-build')).toBe('7');
  expect(res.headers.get('cache-control')).toBe('no-store');
});
