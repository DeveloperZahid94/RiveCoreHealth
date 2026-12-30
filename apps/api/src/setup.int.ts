import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { addTestClinic, removeTestData } from '../../../tools/db/test-data.mjs';
import { Database } from './infrastructure/database/db';
import { startApp } from './testing';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** A new owner sets the clinic up over HTTP, from the first screen to a colleague who signs in. */
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 4);
const PASSWORD = 'copper lantern drift';
const run = randomUUID().slice(0, 8);
let t: Awaited<ReturnType<typeof startApp>>;
let token: string;

const ok = async (method: string, path: string, body?: unknown, as = token) => {
  const res = await t.request(method, `/api/v1/staff/${path}`, as, body);
  const answer = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(answer)}`);
  return answer;
};
const refused = async (method: string, path: string, body?: unknown, as = token) => {
  const res = await t.request(method, `/api/v1/staff/${path}`, as, body);
  return [res.status, (await res.json()).error.code];
};
const accept = async (link: string) => {
  const res = await t.request('POST', '/api/v1/auth/staff/set-password', undefined, { token: link, password: PASSWORD });
  return (await res.json()).session?.accessToken as string;
};
const mailedLink = () => /#([\w-]+)/.exec(t.mails.at(-1)?.text ?? '')?.[1] as string;

beforeAll(async () => {
  t = await startApp(db);
  token = await accept(await addTestClinic(process.env['DATABASE_MIGRATION_URL'] as string, { run }));
});
afterAll(async () => {
  await Promise.all([t?.close(), db.close()]);
  await removeTestData(process.env['DATABASE_MIGRATION_URL'] as string);
});

it('takes a new clinic through its checklist', async () => {
  expect((await ok('GET', 'setup')).steps).toEqual({ profile: false, hours: false, practitioner: false, schedule: false, prices: false, staff: false });
  const [clinic, [branch], services] = await Promise.all([ok('GET', 'clinic'), ok('GET', 'branches'), ok('GET', 'services')]);

  let { version } = await ok('GET', 'settings');
  ({ version } = await ok('PUT', 'settings/profile', { version, name: `Test ${run}`, theme: 'indigo', phone: '+1 555 0100' }));
  const week = [1, 2, 3].flatMap((weekday) => [{ weekday, from: '09:00', to: '13:00' }, { weekday, from: '14:00', to: '18:00' }]);
  await ok('PUT', `branches/${branch.id}/hours`, { version: branch.version, hours: week, holidays: [{ day: '2027-12-25', name: 'Holiday' }] });
  const chair = await ok('POST', `branches/${branch.id}/rooms`, { name: 'Chair 1', kind: 'dental_chair' });
  const practitioner = await ok('PUT', `people/${clinic.user.id}/practitioner`, {
    version: null, title: 'Dr', portalVisible: true, active: true, specialties: ['general_dentistry'], services: null,
  });
  await ok('PUT', `practitioners/${practitioner.id}/schedule`, { version: practitioner.version, branchId: branch.id, week: week.map((w) => ({ ...w, roomId: chair.id })) });
  const { practitioners, ...filling } = services.find((s: { name: string }) => s.name === 'Filling');
  expect(practitioners).toBe(0);
  await ok('PUT', `services/${filling.id}`, { ...filling, price: '80.50', archived: false });
  expect((await ok('GET', 'services')).find((s: { id: string }) => s.id === filling.id)).toMatchObject({ price: '80.50', practitioners: 1 });

  expect((await ok('GET', `practitioners/${practitioner.id}/schedule`)).week).toHaveLength(6);
  expect((await ok('GET', 'setup')).steps).toEqual({ profile: true, hours: true, practitioner: true, schedule: true, prices: true, staff: false });
  await ok('PUT', 'settings/setup', { version, done: true });
  expect(await ok('GET', 'clinic')).toMatchObject({ setupDone: true, theme: 'indigo' });
});

it('invites a colleague, limits them to their role, and shuts them out at once', async () => {
  const [branch] = await ok('GET', 'branches');
  const invited = await ok('POST', 'people', { email: `rosa-${run}@example.test`, fullName: 'Rosa Reception', roles: ['receptionist'], branchIds: [branch.id] });
  expect(invited.emailSent).toBe(true);
  const rosa = await accept(mailedLink());
  expect((await ok('GET', 'branches', undefined, rosa)).length).toBe(1);
  for (const path of ['settings', 'setup', 'people']) expect(await refused('GET', path, undefined, rosa)).toEqual([403, 'permission_denied']);

  const find = async () => (await ok('GET', 'people')).find((p: { id: string }) => p.id === invited.id);
  await ok('POST', `people/${invited.id}/enabled`, { version: (await find()).version, enabled: false });
  expect(await refused('GET', 'branches', undefined, rosa)).toEqual([401, 'session_ended']);
  expect((await find()).status).toBe('disabled');
});

it('gives a temporary password that opens nothing until the person chose their own', async () => {
  const [branch] = await ok('GET', 'branches');
  const email = `tom-${run}@example.test`, sent = t.mails.length;
  const auth = async (path: string, body: unknown) => {
    const res = await t.request('POST', `/api/v1/auth/staff/${path}`, undefined, body);
    return { status: res.status, cookie: res.headers.get('set-cookie'), body: await res.json() };
  };
  const added = await ok('POST', 'people', { email, fullName: 'Tom Temporary', roles: ['receptionist'], branchIds: [branch.id], firstSignIn: 'password' });
  const { password } = added.temporary;
  expect(password).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){2}$/);
  expect(t.mails).toHaveLength(sent);

  const first = await auth('sign-in', { email, password });
  expect(first.body).toEqual({ step: 'new_password', challenge: expect.any(String), email, fullName: 'Tom Temporary' });
  expect(first.cookie).toBeNull();
  const token2 = first.body.challenge;
  expect((await auth('set-password', { token: token2, password })).body.error.code).toBe('same_password');
  expect((await auth('set-password', { token: token2, password: 'short' })).status).toBe(400);
  const own = await auth('set-password', { token: token2, password: PASSWORD });
  expect(own.body.step).toBe('signed_in');
  expect((await auth('sign-in', { email, password })).status).toBe(401);
  const next = await auth('sign-in', { email, password: PASSWORD }); // on another device: the first one is signed out
  expect(next.body.step).toBe('signed_in');
  expect(await refused('GET', 'branches', undefined, own.body.session.accessToken)).toEqual([401, 'session_ended']);

  // A forgotten password: the new one ends what is open. Not for oneself, and not by reception.
  const tom = next.body.session.accessToken, me = (await ok('GET', 'clinic')).user.id;
  expect(await refused('POST', `people/${me}/temporary-password`, {}, tom)).toEqual([403, 'permission_denied']);
  const again = await ok('POST', `people/${added.id}/temporary-password`);
  expect(await refused('GET', 'branches', undefined, tom)).toEqual([401, 'session_ended']);
  expect((await auth('sign-in', { email, password: again.password })).body.step).toBe('new_password');
  expect(await refused('POST', `people/${me}/temporary-password`)).toEqual([403, 'own_access']);
  expect(t.log.join('')).not.toContain(password);
}, 20_000); // hashes many passwords

it('deletes a person, and changes the currency', async () => {
  const [branch] = await ok('GET', 'branches');
  const person = { email: `del-${run}@example.test`, fullName: 'Del', roles: ['receptionist'], branchIds: [branch.id] };
  const { id } = await ok('POST', 'people', person);
  const del = await accept(mailedLink());
  const { version } = (await ok('GET', 'people')).find((p: { id: string }) => p.id === id);
  await ok('POST', `people/${id}/delete`, { version });
  expect(await refused('GET', 'branches', undefined, del)).toEqual([401, 'session_ended']);
  expect((await ok('GET', 'people')).some((p: { id: string }) => p.id === id)).toBe(false);
  expect((await ok('POST', 'people', person)).emailSent).toBe(true);

  const settings = await ok('GET', 'settings');
  expect(await refused('PUT', 'settings/currency', { version: settings.version, currency: 'XYZ', confirmed: false })).toEqual([400, 'invalid_input']);
  await ok('PUT', 'settings/currency', { version: settings.version, currency: 'INR', confirmed: false });
  expect(await ok('GET', 'clinic')).toMatchObject({ currency: 'INR' });
});

it('checks what it is sent before the database sees it', async () => {
  const [branch] = await ok('GET', 'branches');
  expect(await refused('PUT', `branches/${branch.id}/hours`, { version: branch.version, hours: [{ weekday: 1, from: '18:00', to: '09:00' }], holidays: [] })).toEqual([400, 'invalid_input']);
  expect(await refused('PUT', 'settings/nonsense', { version: 1 })).toEqual([404, 'not_found']);
  expect(await refused('PUT', 'numbers/invoice', { prefix: "'; --", digits: 5, nextValue: 1 })).toEqual([400, 'invalid_input']);
  expect(await refused('POST', 'services', { name: 'Free', category: 'x', durationMin: 30, price: 10, taxRateId: null, portalBookable: false })).toEqual([400, 'invalid_input']);
});
