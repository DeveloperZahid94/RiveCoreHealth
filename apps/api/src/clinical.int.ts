import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { addTestClinic, removeTestData } from '../../../tools/db/test-data.mjs';
import { Database } from './infrastructure/database/db';
import { startApp } from './testing';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** A visit over HTTP. The heart of it: once signed, no request changes it (Phase 5 exit). */
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 8);
const run = randomUUID().slice(0, 8);
let t: Awaited<ReturnType<typeof startApp>>, doctor: string, branchId: string, serviceId: string, patientId: string;

const ask = (method: string, path: string, body?: unknown) => t.request(method, `/api/v1/staff/${path}`, doctor, body, { 'idempotency-key': randomUUID() });
const ok = async (method: string, path: string, body?: unknown) => {
  const res = await ask(method, path, body);
  const answer = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(answer)}`);
  return answer;
};
const code = async (method: string, path: string, body?: unknown) => {
  const res = await ask(method, path, body);
  return [res.status, res.status === 204 ? null : (await res.json()).error?.code];
};
const line = { itemId: null, medicineCode: 'amoxicillin-500-mg-capsule', name: 'x', dose: '1 capsule', route: 'oral', frequency: 'three_daily', durationDays: 7, quantity: '21', instructions: '', overrideReason: '' };
const draft = (version: number, answers: object = { main_complaint: 'Sore throat' }) => ({ version, templateId: null, answers, diagnoses: [{ name: 'Acute pharyngitis', icd10: 'J02' }], procedures: [{ serviceId, quantity: 1, note: '' }] });

beforeAll(async () => {
  t = await startApp(db);
  const link = await addTestClinic(process.env['DATABASE_MIGRATION_URL'] as string, { run, categories: ['general_practice'] });
  doctor = (await (await t.request('POST', '/api/v1/auth/staff/set-password', undefined, { token: link, password: 'copper lantern drift' })).json()).session.accessToken;
  branchId = (await ok('GET', 'branches'))[0].id;
  serviceId = (await ok('GET', 'services'))[0].id;
  // The owner also works as a doctor.
  const me = (await ok('GET', 'people'))[0];
  await ok('PUT', `people/${me.id}`, { version: me.version, fullName: me.fullName, roles: ['owner', 'doctor'], branchIds: [branchId] });
  await ok('PUT', `people/${me.id}/practitioner`, { version: null, title: 'Dr', registrationNo: 'R-77', portalVisible: false, active: true, specialties: [], services: null });
  patientId = (await ok('POST', 'patients', { fullName: 'Petra Quill', sex: 'female', birthDate: '1990-05-01', birthEstimated: false, phone: '+1 555 7771', email: '', address: '', branchId })).id;
});
afterAll(async () => {
  await Promise.all([t?.close(), db.close()]);
  await removeTestData(process.env['DATABASE_MIGRATION_URL'] as string);
});

it('goes from the queue to a signed visit that nothing can change', async () => {
  const ticket = await ok('POST', 'walk-ins', { branchId, patientId, practitionerId: null, serviceId: null, note: '' });
  // Asked and measured before the visit.
  expect(await code('POST', `queue/${ticket.id}/preparation`, { reason: null, allergies: [], noKnownAllergies: null, vitals: { systolic: 999 } })).toEqual([400, 'invalid_input']);
  await ok('POST', `queue/${ticket.id}/preparation`, { reason: 'Hurts to swallow', allergies: [], noKnownAllergies: true, vitals: null });
  expect(await ok('GET', `queue/${ticket.id}/preparation`)).toEqual({ reason: 'Hurts to swallow', noKnownAllergies: true, allergies: [], vitals: [] });
  // Twice at once: one visit.
  const [a, b] = await Promise.all([ok('POST', 'encounters', { ticketId: ticket.id }), ok('POST', 'encounters', { ticketId: ticket.id })]);
  expect(a).toEqual(b);
  const path = `encounters/${a.id}`;
  expect(await ok('GET', path)).toMatchObject({ reason: 'Hurts to swallow' });
  await ok('POST', `patients/${patientId}/vitals`, { branchId, values: { systolic: 120, diastolic: 80, temperatureC: 36.6 } });
  await ok('POST', `patients/${patientId}/health`, { kind: 'allergy', name: 'Penicillin', detail: '', severity: 'severe' });
  const { version } = await ok('PUT', path, draft(1));
  expect(await code('PUT', path, draft(1))).toEqual([409, 'version_conflict']);

  // An allergy stops the prescription until there is a reason.
  let rx = await ok('PUT', `${path}/prescription`, { version: null, note: '', items: [line] });
  expect(rx.items[0]).toMatchObject({ name: 'Amoxicillin 500 mg capsule', allergies: ['Penicillin'], checked: true });
  expect(await code('POST', `prescriptions/${rx.id}/issue`, { version: rx.version })).toEqual([422, 'allergy_unacknowledged']);
  rx = await ok('PUT', `${path}/prescription`, { version: rx.version, note: '', items: [{ ...line, overrideReason: 'Tolerated before' }] });
  rx = await ok('POST', `prescriptions/${rx.id}/issue`, { version: rx.version });
  expect(rx).toMatchObject({ status: 'issued', number: 'RX-00001' });
  await ok('POST', `${path}/sign`, { version });

  const before = await ok('GET', path);
  expect(before).toMatchObject({ status: 'signed', writing: false, vitals: [{ systolic: 120, temperatureC: 36.6 }], diagnoses: [{ icd10: 'J02' }], head: { registrationNo: 'R-77' } });
  for (const v of [version, version + 1]) {
    expect(await code('PUT', path, draft(v, { main_complaint: 'Changed' }))).toEqual([422, 'encounter_signed']);
    expect(await code('POST', `${path}/sign`, { version: v })).toEqual([422, 'encounter_signed']);
  }
  expect(await code('POST', `${path}/discard`)).toEqual([422, 'encounter_signed']);
  expect(await code('POST', `${path}/take-over`)).toEqual([404, 'not_found']);
  expect(await code('POST', `vitals/${before.vitals[0].id}/void`)).toEqual([422, 'encounter_signed']);
  expect(await code('POST', `prescriptions/${rx.id}/issue`, { version: rx.version })).toEqual([409, 'version_conflict']);
  expect(await ok('GET', path)).toEqual(before);

  await ok('POST', `${path}/addenda`, { body: 'Swab was negative' });
  expect((await ok('GET', path)).addenda).toMatchObject([{ body: 'Swab was negative' }]);
  expect((await ok('GET', `branches/${branchId}/queue`)).tickets[0]).toMatchObject({ status: 'done', visitId: a.id, measured: true });
  expect(await ok('GET', `prescriptions/${rx.id}`)).toMatchObject({ patient: { allergies: ['Penicillin'] } });
});

it('checks what is sent, and keeps clinical words out of the log', async () => {
  const { id } = await ok('POST', 'encounters', { patientId, branchId });
  expect(await code('PUT', `encounters/${id}`, { ...draft(1), answers: { 'Bad Key': 'x' } })).toEqual([400, 'invalid_input']);
  expect(await code('PUT', `encounters/${id}/prescription`, { version: null, note: '', items: [{ ...line, quantity: '0' }] })).toEqual([400, 'invalid_input']);
  expect(await code('POST', `patients/${patientId}/vitals`, { branchId, values: { systolic: 80, diastolic: 120 } })).toEqual([400, 'invalid_input']);
  expect(await code('POST', `patients/${patientId}/vitals`, { branchId, values: {} })).toEqual([400, 'invalid_input']);
  expect(await code('POST', 'encounters', { patientId, branchId, day: '2020-01-01', time: '10:00' })).toEqual([422, 'too_late']);
  expect((await ok('POST', 'medicines/search', { text: 'amox 500' }))[0].name).toContain('Amoxicillin');
  expect((await ok('POST', 'diagnoses/search', { text: 'pharyngitis' }))[0].code).toBe('J02');
  await ok('POST', `encounters/${id}/discard`);
  expect(t.log.join('')).not.toMatch(/Petra|Sore throat|Penicillin|Tolerated|pharyngitis|amox/i);
});

it('keeps templates and items, and counts prescriptions without names', async () => {
  const [first] = await ok('GET', 'templates');
  const definition = { sections: [{ title: 'Only', fields: [{ key: 'mood', label: 'Mood', type: 'choice', options: ['Good', 'Bad'] }] }] };
  expect(await ok('PUT', `templates/${first.id}`, { version: first.version, name: 'Mine', definition })).toMatchObject({ id: first.id });
  expect((await ok('GET', 'templates'))[0]).toMatchObject({ name: 'Mine', number: 2 });
  expect(await code('POST', 'templates', { name: 'x', definition: { sections: [{ title: 'S', fields: [{ key: 'a', label: 'A', type: 'choice', options: ['One'] }] }] } })).toEqual([400, 'invalid_input']);
  await ok('POST', 'items', { kind: 'medicine', name: 'Amoxil', strength: '500 mg', form: 'capsule', genericName: 'Amoxicillin', medicineCode: 'amoxicillin-500-mg-capsule', prescriptionOnly: true });
  expect((await ok('POST', 'medicines/search', { text: 'amoxil' }))[0]).toMatchObject({ own: true, name: 'Amoxil 500 mg capsule' });
  const favourite = await ok('POST', 'favourites', line);
  expect(await ok('GET', 'favourites')).toHaveLength(1);
  await ok('DELETE', `favourites/${favourite.id}`);
  const today = new Date().toISOString().slice(0, 10);
  const report = await ok('GET', `reports/prescriptions?from=${today}&to=${today}`);
  expect(report).toMatchObject({ prescriptions: 1, overrides: 1, byMedicine: [{ quantity: '21' }] });
  expect(JSON.stringify(report)).not.toContain('Petra');
});
