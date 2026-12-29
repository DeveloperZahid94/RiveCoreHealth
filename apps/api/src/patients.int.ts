import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { addTestClinic, removeTestData } from '../../../tools/db/test-data.mjs';
import { Database } from './infrastructure/database/db';
import { startApp } from './testing';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Patients and files over HTTP: what reception sees, what a file goes through, what the log keeps. */
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 4);
const PASSWORD = 'copper lantern drift';
const run = randomUUID().slice(0, 8);
let folder: string, t: Awaited<ReturnType<typeof startApp>>, owner: string, desk: string, tenant: string, branchId: string, id: string;

const ask = (method: string, path: string, body?: unknown, as = owner) => t.request(method, `/api/v1/staff/${path}`, as, body);
const ok = async (method: string, path: string, body?: unknown, as = owner) => {
  const res = await ask(method, path, body, as);
  const answer = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(answer)}`);
  return answer;
};
const refused = async (method: string, path: string, body?: unknown, as = owner) => {
  const res = await ask(method, path, body, as);
  return [res.status, (await res.json()).error.code];
};
const upload = (bytes: Buffer, as = owner) => ask('POST', 'files', bytes, as);
const accept = async (link: string) =>
  (await (await t.request('POST', '/api/v1/auth/staff/set-password', undefined, { token: link, password: PASSWORD })).json()).session.accessToken as string;
const maria = { fullName: 'Maria Lopez', sex: 'female', birthDate: '1990-05-01', birthEstimated: false, phone: '+1 555 010 2030', email: '', address: '' };

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'rc-files-'));
  t = await startApp(db, { FILES_DIR: folder });
  owner = await accept(await addTestClinic(process.env['DATABASE_MIGRATION_URL'] as string, { run }));
  const clinic = await ok('GET', 'clinic');
  tenant = clinic.id;
  branchId = (await ok('GET', 'branches'))[0].id;
  // The owner also treats patients, and so sees and writes the clinical part.
  const me = (await ok('GET', 'people'))[0];
  await ok('PUT', `people/${me.id}`, { version: me.version, fullName: me.fullName, roles: ['owner', 'doctor'], branchIds: [] });
  await ok('POST', 'people', { email: `desk-${run}@example.test`, fullName: 'Rosa Reception', roles: ['receptionist'], branchIds: [branchId] });
  desk = await accept(/#([\w-]+)/.exec(t.mails.at(-1)?.text ?? '')?.[1] as string);
});
afterAll(async () => {
  await Promise.all([t?.close(), db.close()]);
  await removeTestData(process.env['DATABASE_MIGRATION_URL'] as string);
  await rm(folder, { recursive: true, force: true });
});

it('registers a patient once, and finds them without writing the search into the log', async () => {
  ({ id } = await ok('POST', 'patients', { ...maria, branchId }, desk));
  expect(await refused('POST', 'patients', { ...maria, branchId }, desk)).toEqual([409, 'possible_duplicate']);
  expect(await ok('POST', 'patients/duplicates', maria, desk)).toMatchObject([{ id, fullName: 'Maria Lopez' }]);
  expect(await ok('POST', 'patients/search', { text: 'lop mar' }, desk)).toMatchObject({ rows: [{ id }], total: 1 });
  expect(await ok('POST', 'patients/search', { text: 'lop mar', offset: 25 }, desk)).toEqual({ rows: [], total: 1 });
  expect(await refused('POST', 'patients', { ...maria, branchId, birthDate: '1990-02-31' }, desk)).toEqual([400, 'invalid_input']);
  const { version } = await ok('GET', `patients/${id}`, undefined, desk);
  await ok('PUT', `patients/${id}`, { ...maria, version, status: 'active', address: '1 Main St', identifiers: [{ kind: 'passport', value: 'X1' }], contacts: [] }, desk);
  expect(await refused('PUT', `patients/${id}`, { ...maria, version, status: 'active' }, desk)).toEqual([409, 'version_conflict']);
  expect(t.log.join('')).not.toMatch(/lop|Main St|555 010/i);
});

it('keeps the clinical part from reception', async () => {
  await ok('POST', `patients/${id}/health`, { kind: 'condition', name: 'Diabetes', detail: null });
  await ok('POST', `patients/${id}/health`, { kind: 'allergy', name: 'Penicillin', detail: 'Rash', severity: 'severe' });
  const seen = await ok('GET', `patients/${id}`, undefined, desk);
  expect(seen.health.map((h: { name: string }) => h.name)).toEqual(['Penicillin']);
  expect((await ok('GET', `patients/${id}`)).health).toHaveLength(2);
  expect(await refused('POST', `patients/${id}/health`, { kind: 'condition', name: 'x' }, desk)).toEqual([403, 'permission_denied']);
});

it('cleans pictures, refuses other files, and sends a document only to those who may see it', async () => {
  const photo = await sharp({ create: { width: 40, height: 20, channels: 3, background: 'teal' } }).jpeg().withExif({ IFD0: { Copyright: 'SECRET-PLACE' } }).toBuffer();
  expect(photo.includes('SECRET-PLACE')).toBe(true);
  const { id: fileId } = await (await upload(photo, desk)).json();
  await ok('POST', `patients/${id}/documents`, { fileId, category: 'imaging', title: 'X-ray', dated: '2026-02-01' }, desk);
  expect(await ok('GET', `patients/${id}/documents`, undefined, desk)).toEqual([]); // scanned in, no longer visible to reception
  const [doc] = await ok('GET', `patients/${id}/documents`);
  expect(await refused('GET', `documents/${doc.id}/file`, undefined, desk)).toEqual([404, 'not_found']);

  const res = await ask('GET', `documents/${doc.id}/file`);
  const bytes = Buffer.from(await res.arrayBuffer());
  expect([res.headers.get('content-type'), res.headers.get('cache-control'), res.headers.get('x-content-type-options')]).toEqual(['image/jpeg', 'no-store', 'nosniff']);
  expect((await sharp(bytes).metadata()).width).toBe(40);
  expect(bytes.includes('SECRET-PLACE')).toBe(false);

  for (const bad of ['<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>', '<html>', 'MZ program']) {
    const answer = await upload(Buffer.from(bad));
    expect([answer.status, (await answer.json()).error.code]).toEqual([400, 'file_type']);
  }
  const broken = await upload(Buffer.concat([photo.subarray(0, 30), Buffer.from('nonsense')]));
  expect((await broken.json()).error.code).toBe('file_unreadable');
  expect((await upload(Buffer.alloc(16 * 1024 * 1024))).status).toBe(413);
  expect(await readdir(join(folder, tenant))).toHaveLength(1); // nothing refused was kept
});

it('sets a photo and a logo, and answers with nothing when there is none', async () => {
  const png = await sharp({ create: { width: 8, height: 8, channels: 4, background: 'red' } }).png().toBuffer();
  expect((await ask('GET', `patients/${id}/photo`)).status).toBe(204);
  await ok('PUT', `patients/${id}/photo`, { fileId: (await (await upload(png, desk)).json()).id }, desk);
  expect((await ask('GET', `patients/${id}/photo`, undefined, desk)).headers.get('content-type')).toBe('image/png');
  expect(await refused('PUT', 'logo', { fileId: null }, desk)).toEqual([403, 'permission_denied']);
  await ok('PUT', 'logo', { fileId: (await (await upload(png)).json()).id });
  expect((await ask('GET', 'logo', undefined, desk)).status).toBe(200);
  await ok('PUT', 'logo', { fileId: null });
  expect((await ask('GET', 'logo')).status).toBe(204);
});

it('restricts a record, and merges two', async () => {
  const { id: other } = await ok('POST', 'patients', { ...maria, branchId, fullName: 'M. Lopez', duplicateOk: true });
  const restrict = async (restricted: boolean) => ok('PUT', `patients/${id}/restriction`, { version: (await ok('GET', `patients/${id}`)).version, restricted, userIds: [] });
  await restrict(true);
  expect(await refused('GET', `patients/${id}`, undefined, desk)).toEqual([403, 'record_restricted']);
  expect(await refused('PUT', `patients/${id}/restriction`, { version: 1, restricted: false, userIds: [] }, desk)).toEqual([403, 'record_restricted']);
  await restrict(false);
  await ok('POST', `patients/${other}/merge`, { intoId: id });
  expect(await ok('GET', `patients/${other}`)).toMatchObject({ mergedInto: { id } });
  await ok('POST', `patients/${other}/unmerge`);
  expect(await ok('GET', `patients/${other}`)).toMatchObject({ mergedInto: null });
});
