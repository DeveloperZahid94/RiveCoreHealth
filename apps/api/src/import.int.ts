import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { addTestClinic, openTestClinic, removeTestData } from '../../../tools/db/test-data.mjs';
import { Database } from './infrastructure/database/db';
import { startApp } from './testing';

const root = resolve(import.meta.dirname, '../../..'), envFile = join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Bringing a clinic in, over HTTP: what the browser read from a file, reviewed, written and taken back. */
const owning = process.env['DATABASE_MIGRATION_URL'] as string, run = randomUUID().slice(0, 8);
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 6), sql = new pg.Client({ connectionString: owning });
let t: Awaited<ReturnType<typeof startApp>>, owner: string, branchId: string;
const call = async (method: string, path: string, body?: unknown) => {
  const res = await t.request(method, `/api/v1/${path}`, owner, body), text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const send = (kind: string, placeId: string | null, rows: Record<string, string>[], key: string | null, duplicates = false) =>
  call('POST', 'staff/imports', { kind, placeId, file: `${kind}.csv`, duplicates, key, rows: rows.map((cells, i) => ({ n: i + 2, cells })) });

beforeAll(async () => {
  await sql.connect();
  t = await startApp(db);
  const token = await addTestClinic(owning, { run });
  const entered = await t.request('POST', '/api/v1/auth/staff/set-password', undefined, { token, password: 'copper lantern drift' });
  owner = ((await entered.json()) as { session: { accessToken: string } }).session.accessToken;
  await openTestClinic(owning, run);
  branchId = (await call('GET', 'staff/branches')).body[0].id;
}, 60_000);
afterAll(async () => {
  await Promise.all([t?.close(), db.close(), sql.end()]);
  await removeTestData(owning);
});

it('reviews, brings in and takes back patients', async () => {
  const rows: Record<string, string>[] = [
    { number: 'P-00100', fullName: 'Maria Lopez', sex: 'female', birthDate: '1990-05-01', phone: '+1 555 010 2030', email: 'MARIA@example.test', nationalId: 'N-1', contactName: 'Jo' },
    { fullName: 'Omar Hassan', age: '68', phone: '+1 555 010 2031' },
    { fullName: 'No Birthday', phone: '+1 555 010 2032' },
    { fullName: 'Bad Sex', sex: 'perhaps', birthDate: '1990-05-01', phone: '+1 555 010 2033' },
    { fullName: 'Bad Mail', birthDate: '1990-05-01', phone: '+1 555 010 2034', email: 'nowhere' },
    { fullName: 'maria lopez', birthDate: '1990-05-01', phone: '+1 555 010 2035' },
    { fullName: 'Tomorrow', birthDate: '2999-05-01', phone: '+1 555 010 2036' },
    { fullName: 'Old Age', age: '200', phone: '+1 555 010 2036' },
  ];
  const problems = [
    { row: 4, field: 'birthDate', code: 'invalid_input' }, { row: 5, field: 'sex', code: 'invalid_input' }, { row: 6, field: 'email', code: 'invalid_input' },
    { row: 7, field: null, code: 'possible_duplicate' }, { row: 8, field: 'birthDate', code: 'invalid_input' }, { row: 9, field: 'age', code: 'invalid_input' },
  ];
  const seen = async () => (await call('POST', 'staff/patients/search', { text: '' })).body.rows as { mrn: string; fullName: string; birthEstimated: boolean }[];
  expect(await send('patients', branchId, rows, null)).toEqual({ status: 200, body: { id: null, ready: 2, problems } });
  expect(await seen()).toHaveLength(0);
  const key = randomUUID(), done = await send('patients', branchId, rows, key);
  expect(done).toMatchObject({ status: 201, body: { ready: 2, problems } });
  expect((await send('patients', branchId, rows, key)).body.id).toBe(done.body.id);
  expect((await seen()).map((p) => [p.mrn, p.fullName, p.birthEstimated]).sort()).toEqual([['P-00100', 'Maria Lopez', false], ['P-00101', 'Omar Hassan', true]]);
  expect((await call('GET', 'staff/imports')).body).toMatchObject([{ id: done.body.id, kind: 'patients', rows: 2, undone: 0 }]);
  expect((await call('POST', `staff/imports/${done.body.id}/undo`)).body).toEqual({ undone: 2, kept: 0 });
  expect(await seen()).toHaveLength(0);
});

it('takes a long file, and refuses one that is longer', async () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ fullName: `Person ${i} ${'x'.repeat(60)}`, birthDate: '1990-05-01', phone: `+1 555 ${1_000_000 + i}`, address: 'y'.repeat(120) }));
  expect((await send('patients', branchId, many(1000), null)).body).toEqual({ id: null, ready: 1000, problems: [] });
  const both = await Promise.all([send('patients', branchId, many(500), null), send('patients', branchId, many(500), null)]);
  expect(both.map((r) => r.body.error?.code ?? r.status).sort()).toEqual([200, 'import_running']); // one at a time: it does not queue
  expect((await send('patients', branchId, many(5001), null)).status).toBe(400);
  expect((await call('POST', 'staff/patients/search', { text: 'z'.repeat(200_000) })).status).toBe(413); // the usual limit still holds elsewhere
});

it('names the column for the other lists, and brings in items with their stock', async () => {
  const field = async (kind: string, place: string | null, cells: Record<string, string>) => (await send(kind, place, [cells], null)).body.problems[0]?.field;
  expect(await field('services', null, { name: 'Check', minutes: 'long' })).toBe('minutes');
  expect(await field('services', null, { name: 'Check', price: '1,x' })).toBe('price');
  expect(await field('services', null, { name: 'Check', online: 'perhaps' })).toBe('online');
  expect(await field('balances', branchId, { number: 'P-1', amount: '0' })).toBe('amount');
  expect(await field('items', null, { kind: 'toy', name: 'X' })).toBe('kind');
  const location = (await call('GET', 'staff/inventory/options')).body?.locations?.[0]?.id;
  expect(location).toBeTruthy();
  expect(await field('stock', location, { item: 'X', quantity: '1', expires: 'soon' })).toBe('expires');
  expect(await field('stock', location, { item: 'X', quantity: '-1' })).toBe('quantity');
  expect((await send('items', null, [{ name: 'Amoxil', genericName: 'Amoxicillin', strength: '500 mg', form: 'Capsule', price: '0.5' }], randomUUID())).body.ready).toBe(1);
  expect((await send('stock', location, [{ item: 'Amoxil', batch: 'A1', expires: '2099-01-31', quantity: '20', unitCost: '0.125' }], randomUUID())).body).toMatchObject({ ready: 1, problems: [] });
});
