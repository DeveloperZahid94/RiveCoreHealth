import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { addTestClinic, openTestClinic, openTestPortal, removeTestData } from '../../../tools/db/test-data.mjs';
import { Database } from './infrastructure/database/db';
import { startApp } from './testing';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const DB = process.env['DATABASE_MIGRATION_URL'] as string;

/** The portal over HTTP: from the public page to a visit, and whose cookie opens what (docs 5). */
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 8);
let owner: string, t: Awaited<ReturnType<typeof startApp>>, slug: string, other: string, clinic: { branches: { id: string }[]; services: { id: string; name: string }[] };
const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

const get = (path: string, token?: string) => t.request('GET', `/api/v1/${path}`, token);
const post = (path: string, body: unknown, token?: string, headers: Record<string, string> = {}) => t.request('POST', `/api/v1/${path}`, token, body, headers);
const answer = async (res: Response) => { const body = res.status === 204 || res.status === 202 ? null : await res.json(); if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(body)}`); return body; };
const fails = async (res: Response) => [res.status, (await res.json()).error.code];
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];

async function signIn(at: string, email: string) {
  const mine = () => t.mails.filter((m) => m.to === email.toLowerCase()), before = mine().length;
  await answer(await post(`auth/portal/${at}/code`, { email }));
  await vi.waitFor(() => expect(mine()).toHaveLength(before + 1)); // sent after the answer
  const code = (/(\d{3}) (\d{3})/.exec(mine().at(-1)?.text ?? '') ?? []).slice(1).join('');
  const res = await post(`auth/portal/${at}/sign-in`, { email, code });
  return { token: (await answer(res)).accessToken as string, cookie: cookieOf(res), setCookie: res.headers.get('set-cookie') ?? '' };
}

beforeAll(async () => {
  t = await startApp(db);
  const runs = [randomUUID().slice(0, 8), randomUUID().slice(0, 8)];
  for (const run of runs) {
    const link = await addTestClinic(DB, { run });
    const { session } = await answer(await post('auth/staff/set-password', { token: link, password: 'copper lantern drift' }));
    owner ??= session.accessToken; // of the first clinic
    await openTestClinic(DB, run);
  }
  expect(await fails(await get(`public/clinics/test-${runs[0]}`))).toEqual([404, 'portal_closed']); // until the clinic opens it
  [slug, other] = (await Promise.all(runs.map((run) => openTestPortal(DB, run)))).map((p) => p.slug);
  clinic = await answer(await get(`public/clinics/${slug}`));
}, 60_000);
afterAll(async () => {
  await Promise.all([t?.close(), db.close()]);
  await removeTestData(DB);
});

it('shows the public page and its own app description', async () => {
  const page = await get(`public/clinics/${slug}`);
  expect(page.headers.get('cache-control')).toBe('public, max-age=60');
  expect(JSON.stringify(await page.json())).not.toMatch(/@example\.test/);
  expect(await answer(await get(`public/clinics/${slug}/manifest.webmanifest`))).toMatchObject({ scope: `/c/${slug}`, start_url: `/c/${slug}` });
  expect((await get(`public/clinics/${slug}/logo`)).status).toBe(204);
  expect((await get('public/clinics/no-such-clinic')).status).toBe(404);
  // A write needs the page's own origin, although nobody is signed in.
  expect(await fails(await post(`public/clinics/${slug}/hold`, {}, undefined, { origin: 'https://evil.test' }))).toEqual([403, 'origin_not_allowed']);
});

it('books: a time first, then a code, then the visit; and one of two visitors gets the last time', async () => {
  const input = { branchId: clinic.branches[0].id, serviceId: clinic.services[0].id, practitionerId: null, day, time: '09:00' };
  const both = await Promise.all([post(`public/clinics/${slug}/hold`, input), post(`public/clinics/${slug}/hold`, input)]);
  expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  const { hold } = await (both.find((r) => r.status === 201) as Response).json();
  const times = await answer(await get(`public/clinics/${slug}/times?branchId=${input.branchId}&serviceId=${input.serviceId}&from=${day}&days=1`));
  expect(times.days[0].times).not.toContain('09:00');

  const { token } = await signIn(slug, 'Paul.Newman@example.test');
  expect(await answer(await get('portal/me', token))).toMatchObject({ email: 'paul.newman@example.test', people: [] });
  const { patientId } = await answer(await post('portal/me/people', { relation: 'self', fullName: 'Paul Newman', sex: 'male', birthDate: '1980-02-03', phone: '+1 555 010 3040' }, token));
  const key = randomUUID(), book = () => post('portal/visits', { hold, patientId, note: 'First visit' }, token, { 'idempotency-key': key });
  const [a, b] = await Promise.all([book().then(answer), book().then(answer)]);
  expect(a.id).toBe(b.id);
  expect(a).toMatchObject({ day, from: '09:00', status: 'booked', canCancel: true });
  expect(await fails(await post('portal/visits', { hold, patientId }, token))).toEqual([400, 'idempotency_key_required']);
  const moved = await answer(await post(`portal/visits/${a.id}/move`, { version: a.version, day, time: '10:00', practitionerId: null }, token));
  expect(moved.from).toBe('10:00');
  expect(await answer(await post(`portal/visits/${a.id}/cancel`, {}, token))).toMatchObject({ status: 'cancelled' });
  expect((await answer(await get(`portal/people/${patientId}/records`, token)))).toEqual({ prescriptions: [], documents: [] });
});

it('asks the clinic’s own questions, and shows a review only after the clinic allowed it', async () => {
  const { version } = await answer(await get('staff/settings', owner)), put = (path: string, body: unknown, as: string) => t.request('PUT', `/api/v1/${path}`, as, body);
  const asked = { id: 'q1', label: 'Is it your first visit?', kind: 'yes_no', options: [], required: true };
  expect((await put('staff/settings/questions', { version, practitioner: true, note: true, steps: [{ title: 'Visit', questions: [{ ...asked, kind: 'choice', options: ['Only one'] }] }] }, owner)).status).toBe(400);
  await answer(await put('staff/settings/questions', { version, practitioner: true, note: true, steps: [{ title: 'Visit', questions: [asked] }] }, owner));
  expect((await answer(await get(`public/clinics/${slug}`))).questions.steps[0].questions[0].label).toBe(asked.label);

  // Its own words for what is there from the start; and only a service that can be booked may be the only one.
  const next = (await answer(await get('staff/settings', owner))).version, all = { version: next, practitioner: true, note: true, steps: [{ title: 'Visit', questions: [asked] }] };
  expect(await fails(await put('staff/settings/questions', { ...all, service: randomUUID() }, owner))).toEqual([400, 'invalid_input']);
  expect((await put('staff/settings/questions', { ...all, words: { service: 'x'.repeat(31) } }, owner)).status).toBe(400);
  await answer(await put('staff/settings/questions', { ...all, sex: false, service: clinic.services[0].id, words: { patientTitle: 'About you' } }, owner));
  expect((await answer(await get(`public/clinics/${slug}`))).questions).toMatchObject({ sex: false, service: clinic.services[0].id, words: { patientTitle: 'About you' } });

  const { token } = await signIn(slug, 'rita@example.test');
  const { patientId } = await answer(await post('portal/me/people', { relation: 'self', fullName: 'Rita Reed', sex: 'female', birthDate: '1985-02-03', phone: '+1 555 010 3042' }, token));
  const { hold } = await answer(await post(`public/clinics/${slug}/hold`, { branchId: clinic.branches[0].id, serviceId: clinic.services[0].id, practitionerId: null, day, time: '11:00' }));
  const book = (answers?: object) => post('portal/visits', { hold, patientId, answers }, token, { 'idempotency-key': randomUUID() });
  expect(await fails(await book())).toEqual([422, 'questions_changed']);
  const visit = await answer(await book({ q1: 'Yes' }));
  expect((await answer(await get(`staff/appointments/${visit.id}`, owner))).answers).toEqual([{ question: asked.label, answer: 'Yes' }]);

  const review = { stars: 4, comment: 'Kind people.', showName: true };
  expect(await fails(await put(`portal/visits/${visit.id}/review`, review, token))).toEqual([422, 'status_changed']); // it has not been yet
  const direct = new pg.Client({ connectionString: DB });
  await direct.connect();
  await direct.query(`UPDATE sched.appointments SET status = 'completed', starts_at = now() - interval '2 days', ends_at = now() - interval '47 hours', busy = tstzrange(now() - interval '2 days', now() - interval '47 hours') WHERE id = $1`, [visit.id]);
  await direct.end();
  await answer(await put(`portal/visits/${visit.id}/review`, review, token));
  const shown = async () => (await answer(await get(`public/clinics/${slug}`))).reviews;
  expect((await shown()).items).toEqual([]);
  const { rows: [waiting] } = await answer(await get('staff/reviews?status=waiting', owner));
  await answer(await put(`staff/reviews/${waiting.id}`, { version: waiting.version, publish: true, reply: 'Thank you' }, owner));
  expect(await shown()).toMatchObject({ count: 1, average: 4, items: [{ name: 'Rita R.', comment: 'Kind people.', reply: 'Thank you' }] });
});

it('keeps codes and cookies to one clinic, and to patients', async () => {
  const email = 'cora@example.test';
  const { token, cookie, setCookie } = await signIn(slug, email);
  expect(setCookie).toMatch(new RegExp(`Path=/api/v1/auth/portal/${slug};.*HttpOnly.*SameSite=Strict`, 's'));
  expect(await fails(await post(`auth/portal/${slug}/code`, { email }))).toEqual([429, 'code_too_soon']);
  expect(await fails(await post(`auth/portal/${slug}/sign-in`, { email, code: '000000' }))).toEqual([400, 'invalid_code']);
  // The same answer for somebody the clinic knows and somebody it does not.
  expect((await post(`auth/portal/${slug}/code`, { email: 'stranger@example.test' })).status).toBe(202);
  expect((await get('staff/clinic', token)).status).toBe(401);

  const next = await post(`auth/portal/${slug}/refresh`, {}, undefined, { cookie });
  const again = await answer(next);
  expect(again.user.email).toBe(email);
  // The other clinic is another account: nothing of the first is there.
  const there = await signIn(other, email);
  expect(again.user.id).not.toBe((await answer(await post(`auth/portal/${other}/refresh`, {}, undefined, { cookie: there.cookie }))).user.id);

  expect((await get('portal/me', token)).status).toBe(200);
  await answer(await post('portal/me/sessions/end-all', {}, token));
  expect(await fails(await get('portal/me', token))).toEqual([401, 'session_ended']);
  expect((await post(`auth/portal/${slug}/refresh`, {}, undefined, { cookie: cookieOf(next) })).status).toBe(204);
});

it('asks for a new code when the last one is old', async () => {
  const { token } = await signIn(slug, 'olga@example.test');
  const { patientId } = await answer(await post('portal/me/people', { relation: 'self', fullName: 'Olga Old', sex: 'female', birthDate: '1970-02-03', phone: '+1 555 010 3041' }, token));
  const me = await t.tokens.verify('patient', token);
  const old = await t.tokens.sign('patient', { ...me, codeAt: new Date(Date.now() - 31 * 60_000).toISOString() });
  expect(await fails(await get(`portal/people/${patientId}/records`, old))).toEqual([403, 'code_needed']);
  expect((await get(`portal/people/${patientId}/bills`, old)).status).toBe(200);
});
