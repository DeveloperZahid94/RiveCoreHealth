import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { addTestClinic, removeTestData } from '../../../tools/db/test-data.mjs';
import { Database } from './infrastructure/database/db';
import { startApp } from './testing';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Teeth over HTTP: from what was found to an invoice with the agreed price (Phase 8 exit). */
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 8);
let t: Awaited<ReturnType<typeof startApp>>, dentist: string, branchId: string, patientId: string, filling: { id: string; name: string };

const ask = (method: string, path: string, body?: unknown, key: string = randomUUID()) => t.request(method, `/api/v1/staff/${path}`, dentist, body, { 'idempotency-key': key });
const ok = async (method: string, path: string, body?: unknown, key?: string) => {
  const res = await ask(method, path, body, key);
  const answer = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(answer)}`);
  return answer;
};
const code = async (method: string, path: string, body?: unknown) => {
  const res = await ask(method, path, body);
  return [res.status, res.status === 204 ? null : (await res.json()).error?.code];
};

beforeAll(async () => {
  t = await startApp(db);
  const link = await addTestClinic(process.env['DATABASE_MIGRATION_URL'] as string, { run: randomUUID().slice(0, 8), categories: ['dental'] });
  dentist = (await (await t.request('POST', '/api/v1/auth/staff/set-password', undefined, { token: link, password: 'copper lantern drift' })).json()).session.accessToken;
  branchId = (await ok('GET', 'branches'))[0].id;
  const service = (await ok('GET', 'services')).find((s: { name: string }) => s.name === 'Filling');
  expect(service.chartCode).toBe('filling');
  const { id, ...rest } = service;
  await ok('PUT', `services/${id}`, { ...rest, price: '80.00', archived: false });
  filling = service;
  const me = (await ok('GET', 'people'))[0];
  await ok('PUT', `people/${me.id}`, { version: me.version, fullName: me.fullName, roles: ['owner', 'doctor'], branchIds: [branchId] });
  await ok('PUT', `people/${me.id}/practitioner`, { version: null, title: 'Dr', registrationNo: 'D-8', portalVisible: false, active: true, specialties: ['general_dentistry'], services: null });
  patientId = (await ok('POST', 'patients', { fullName: 'Petra Quill', sex: 'female', birthDate: '1990-05-01', birthEstimated: false, phone: '+1 555 7771', email: '', address: '', branchId })).id;
});
afterAll(async () => {
  await Promise.all([t?.close(), db.close()]);
  await removeTestData(process.env['DATABASE_MIGRATION_URL'] as string);
});

it('goes from a finding to a plan, a signed visit and an invoice', async () => {
  const chart = `patients/${patientId}/dental`;
  await ok('POST', chart, { branchId, teeth: [16, 26], surfaces: ['M', 'O'], code: 'caries' });
  expect(await code('POST', chart, { branchId, teeth: [16], code: 'caries' })).toEqual([422, 'surfaces_missing']);
  expect((await code('POST', chart, { branchId, teeth: [19], code: 'missing' }))[0]).toBe(400);

  // Sent twice with one key: one plan.
  const input = { patientId, branchId, name: 'Two fillings', note: '', items: [16, 26].map((tooth) => ({ phase: 1, serviceId: filling.id, tooth, surfaces: ['M', 'O'], price: '75' })) }, key = randomUUID();
  const [a, b] = await Promise.all([ok('POST', 'treatment-plans', input, key), ok('POST', 'treatment-plans', input, key)]);
  expect(a.id).toBe(b.id);
  const move = async (action: string, more: object = {}) => { const { version } = await ok('GET', `treatment-plans/${a.id}`); return ok('POST', `treatment-plans/${a.id}/move`, { version, action, ...more }); };
  await move('present');
  expect((await code('POST', `treatment-plans/${a.id}/move`, { version: 1, action: 'accept', by: 'Petra Quill' }))[0]).toBe(409);
  await move('accept', { by: 'Petra Quill' });
  const plan = await ok('GET', `treatment-plans/${a.id}`);
  expect(plan).toMatchObject({ status: 'accepted', total: '150.00', decidedBy: 'Petra Quill' });

  const { id: visit } = await ok('POST', 'encounters', { patientId, branchId });
  const { version } = await ok('PUT', `encounters/${visit}`, { version: 1, templateId: null, answers: { main_complaint: 'Filling' }, diagnoses: [], procedures: [{ serviceId: filling.id, quantity: 1, note: '', tooth: 16, surfaces: ['M', 'O'], planItemId: plan.items[0].id }] });
  await ok('POST', `encounters/${visit}/sign`, { version });

  const after = await ok('GET', chart);
  expect(after.plans[0]).toMatchObject({ status: 'in_progress', items: [{ doneIn: visit }, { doneOn: null }] });
  expect(after.records.map((r: { tooth: number; code: string; status: string }) => [r.tooth, r.code, r.status])).toEqual(expect.arrayContaining([[16, 'caries', 'existing'], [26, 'caries', 'existing'], [16, 'filling', 'completed']]));
  expect((await ok('GET', `encounters/${visit}`)).procedures).toMatchObject([{ toothText: '16 MO' }]);
  const invoice = await ok('GET', `invoices/${(await ok('POST', `encounters/${visit}/invoice`)).id}`);
  expect(invoice.items).toMatchObject([{ name: 'Filling (16 MO)', unitPrice: '75.00' }]);
});

it('shows the other numbering without changing a record', async () => {
  const { version } = await ok('GET', 'settings');
  await ok('PUT', 'settings/dental', { version, numbering: 'universal' });
  const chart = await ok('GET', `patients/${patientId}/dental`);
  expect(chart.numbering).toBe('universal');
  expect(chart.records[0].tooth).toBe(16);
  expect(chart.plans[0].items[0].toothText).toBe('3 MO');
});
