import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { addTestClinic, removeTestData } from '../../../tools/db/test-data.mjs';
import { Database } from './infrastructure/database/db';
import { startApp } from './testing';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Booking over HTTP. The heart of it: many people want the same time, one gets it (AP-3). */
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 12); // enough connections to really collide
const run = randomUUID().slice(0, 8);
let t: Awaited<ReturnType<typeof startApp>>, owner: string, tenantId: string, branchId: string, practitionerId: string, serviceId: string, roomId: string;
const patients: string[] = [];

const ask = (method: string, path: string, body?: unknown, key: string = randomUUID()) => t.request(method, `/api/v1/staff/${path}`, owner, body, { 'idempotency-key': key });
const ok = async (method: string, path: string, body?: unknown, key?: string) => {
  const res = await ask(method, path, body, key);
  const answer = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(answer)}`);
  return answer;
};
/** The Monday after next: always in the future, always a working day. */
const monday = (() => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 14);
  return d.toISOString().slice(0, 10);
})();
const booking = (time: string, patient = 0) => ({ branchId, patientId: patients[patient], practitionerId, serviceId, day: monday, time, note: null });

beforeAll(async () => {
  t = await startApp(db);
  const link = await addTestClinic(process.env['DATABASE_MIGRATION_URL'] as string, { run });
  owner = (await (await t.request('POST', '/api/v1/auth/staff/set-password', undefined, { token: link, password: 'copper lantern drift' })).json()).session.accessToken;
  tenantId = (await ok('GET', 'clinic')).id;
  branchId = (await ok('GET', 'branches'))[0].id;
  roomId = (await ok('POST', `branches/${branchId}/rooms`, { name: 'Room 1', kind: 'consultation' })).id;
  serviceId = (await ok('POST', 'services', { name: 'Check', category: 'General', durationMin: 30, bufferMin: 0, price: '', taxRateId: null, portalBookable: false })).id;
  const me = (await ok('GET', 'people'))[0];
  const p = await ok('PUT', `people/${me.id}/practitioner`, { version: null, title: 'Dr', registrationNo: '', portalVisible: false, active: true, specialties: [], services: null });
  practitionerId = p.id;
  await ok('PUT', `practitioners/${p.id}/schedule`, { version: p.version, branchId, week: [{ weekday: 1, from: '09:00', to: '17:00', roomId }] });
  for (let i = 0; i < 10; i++) patients.push((await ok('POST', 'patients', { fullName: `Patient ${i}`, sex: 'female', birthDate: `199${i}-05-01`, birthEstimated: false, phone: `+1 555 77${i}00${i}`, email: '', address: '', branchId })).id);
});
afterAll(async () => {
  await Promise.all([t?.close(), db.close()]);
  await removeTestData(process.env['DATABASE_MIGRATION_URL'] as string);
});

it('gives one time to exactly one of ten people who ask at the same moment', async () => {
  for (const time of ['09:00', '10:00', '11:00', '12:00', '13:00']) {
    const answers = await Promise.all(patients.map(async (_, i) => {
      const res = await ask('POST', 'appointments', booking(time, i));
      return res.status === 201 ? 'booked' : (await res.json()).error.code;
    }));
    expect(answers.sort()).toEqual(['booked', ...Array(9).fill('slot_taken')]);
  }
  expect((await ok('GET', `branches/${branchId}/calendar?from=${monday}&days=1`)).appointments).toHaveLength(5);
});

it('books once when the same request arrives several times at once', async () => {
  const key = randomUUID();
  const ids = await Promise.all([1, 2, 3, 4].map(async () => (await ok('POST', 'appointments', booking('14:00'), key)).id));
  expect(new Set(ids).size).toBe(1);
  const res = await t.request('POST', '/api/v1/staff/appointments', owner, booking('15:00'));
  expect([res.status, (await res.json()).error.code]).toEqual([400, 'idempotency_key_required']);
});

it('gives different tokens to people who arrive together, and different patients to those who call', async () => {
  const tickets = await Promise.all(patients.slice(0, 6).map((patientId) => ok('POST', 'walk-ins', { branchId, patientId, practitionerId: null, serviceId: null, note: '' })));
  expect(tickets.map((x) => x.number).sort()).toEqual([1, 2, 3, 4, 5, 6]);
  const called = await Promise.all([1, 2, 3].map(() => ok('POST', `branches/${branchId}/queue/next`, { practitionerId })));
  expect(new Set(called.map((c) => c.id)).size).toBe(3);
});

it('offers what is free, moves an appointment, and cancels it with a reason', async () => {
  const free = await ok('GET', `branches/${branchId}/availability?serviceId=${serviceId}&from=${monday}&days=1`);
  expect(free.map((s: { time: string }) => s.time)).toEqual(expect.arrayContaining(['09:30', '16:30']));
  expect(free.map((s: { time: string }) => s.time)).not.toContain('09:00');
  const { id } = await ok('POST', 'appointments', booking('16:00'));
  const { version } = await ok('PUT', `appointments/${id}`, { version: 1, time: '16:30' });
  const stale = await ask('PUT', `appointments/${id}`, { version: 1, time: '16:15' });
  expect([stale.status, version]).toEqual([409, 2]);
  expect((await ask('POST', `appointments/${id}/cancel`, { reason: ' ' })).status).toBe(400);
  expect(await ok('POST', `appointments/${id}/cancel`, { reason: 'Ill' })).toEqual({ cancelled: 1 });
  expect(await ok('GET', `appointments/${id}`)).toMatchObject({ status: 'cancelled', from: '16:30', cancelReason: 'Ill' });
  expect(t.log.join('')).not.toMatch(/Patient \d|Ill/);
});

it('opens a stream for the branch, and only for a branch of this clinic', async () => {
  expect((await ask('GET', `branches/${randomUUID()}/live`)).status).toBe(404);
  const res = await ask('GET', `branches/${branchId}/live`);
  expect([res.headers.get('content-type'), res.headers.get('content-encoding')]).toEqual(['text/event-stream', null]);
  const reader = (res.body as ReadableStream<Uint8Array>).getReader(), text = new TextDecoder();
  expect(text.decode((await reader.read()).value)).toContain('open');
  t.live.publish([{ tenantId: randomUUID(), branchId, event: 'other.clinic' }, { tenantId, branchId, event: 'queue.changed' }]);
  expect(text.decode((await reader.read()).value)).toBe('data: queue.changed\n\n');
  await reader.cancel();
});

it('refuses a link nobody was sent', async () => {
  const res = await t.request('POST', '/api/v1/visit/link', undefined, { token: randomUUID() });
  expect([res.status, (await res.json()).error.code]).toEqual([404, 'link_expired']);
});
