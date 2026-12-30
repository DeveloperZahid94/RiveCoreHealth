import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pino } from 'pino';
import sharp from 'sharp';
import { addTestClinic, giveModules, openTestClinic, removeTestData } from '../../../tools/db/test-data.mjs';
import { Database } from './infrastructure/database/db';
import { DiskFileStore } from './infrastructure/files/file-store';
import { startApp } from './testing';
import { Worker } from './worker';

const root = resolve(import.meta.dirname, '../../..'), envFile = join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Expenses, attendance, leave and salaries over HTTP, on the real database. */
const owning = process.env['DATABASE_MIGRATION_URL'] as string, run = randomUUID().slice(0, 8), filesDir = resolve(root, process.env['FILES_DIR'] ?? 'var/files');
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 6), today = new Date().toISOString().slice(0, 10), thisMonth = today.slice(0, 7);
let t: Awaited<ReturnType<typeof startApp>>, owner: string, nurse: string, branchId: string, methodId: string, nurseId: string;

const ask = (as: string, method: string, path: string, body?: unknown, key: string = randomUUID()) => t.request(method, `/api/v1/staff/${path}`, as, body, { 'idempotency-key': key });
const ok = async (as: string, method: string, path: string, body?: unknown, key?: string) => {
  const res = await ask(as, method, path, body, key), answer = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(answer)}`);
  return answer;
};
const code = async (as: string, method: string, path: string, body?: unknown) => {
  const res = await ask(as, method, path, body);
  return [res.status, res.status === 204 ? null : (await res.json()).error?.code];
};
const enter = async (token: string): Promise<string> => (await (await t.request('POST', '/api/v1/auth/staff/set-password', undefined, { token, password: 'copper lantern drift' })).json()).session.accessToken;
const picture = async () => sharp({ create: { width: 320, height: 240, channels: 3, background: '#0f766e' } }).jpeg().toBuffer();
const work = () => ({ version: null, attendance: true, again: true, branchId, startedOn: '2024-01-01', endedOn: null, weeklyOff: null, from: null, to: null });

beforeAll(async () => {
  t = await startApp(db, { FILES_DIR: filesDir });
  owner = await enter(await addTestClinic(owning, { run }));
  nurse = await enter((await openTestClinic(owning, run)).nurse);
  branchId = (await ok(owner, 'GET', 'branches'))[0].id;
  methodId = (await ok(owner, 'GET', 'expenses/options')).methods[0].id;
  nurseId = (await ok(nurse, 'GET', 'clinic')).user.id;
});
afterAll(async () => {
  await Promise.all([t?.close(), db.close()]);
  await removeTestData(owning);
});

it('writes a bill once, takes payments up to what is open, and keeps its receipt private', async () => {
  const { id: payeeId } = await ok(owner, 'POST', 'payees', { name: 'City Homes', phone: '', email: '', note: '' });
  const file = await ok(owner, 'POST', 'files', await picture()), key = randomUUID();
  const bill = { branchId, day: today, category: 'rent', amount: '100', payeeId, dueOn: today, reference: 'R-1', note: 'Quill Street', methodId, paidNow: '25', fileIds: [file.id] };
  const ids = await Promise.all(Array.from({ length: 6 }, () => ok(owner, 'POST', 'expenses', bill, key)));
  expect(new Set(ids.map((x) => x.id)).size).toBe(1);
  const id = ids[0].id, race = await Promise.all(Array.from({ length: 4 }, () => code(owner, 'POST', `expenses/${id}/payments`, { day: today, amount: '30', methodId, note: '' })));
  expect(race.filter(([s]) => s === 204)).toHaveLength(2); // 25 + 30 + 30 of 100
  const e = await ok(owner, 'GET', `expenses/${id}`);
  expect(e).toMatchObject({ status: 'partly_paid', paid: '85.00', due: '15.00', payee: 'City Homes', receipts: [{ mime: 'image/jpeg' }] });
  expect((await ask(owner, 'GET', `expense-receipts/${e.receipts[0].id}`)).headers.get('content-type')).toContain('image/jpeg');
  expect(await code(nurse, 'GET', `expense-receipts/${e.receipts[0].id}`)).toEqual([403, 'permission_denied']);
  expect(await ok(owner, 'POST', `branches/${branchId}/expenses/search`, { from: today, to: today, status: 'open', text: 'quill' })).toMatchObject({ open: '15.00', openCount: 1, rows: [{ id }] });
  expect(await ok(owner, 'GET', `expenses/report?from=${today}&to=${today}`)).toMatchObject({ total: '100.00', paid: '85.00', byPayee: [{ name: 'City Homes', amount: '100.00' }] });
  expect(t.log.join('')).not.toMatch(/quill|City Homes/i);
  expect(await code(owner, 'POST', 'expenses', { ...bill, amount: '-1' })).toEqual([400, 'invalid_input']);
});

it('writes what repeats by itself', async () => {
  await ok(owner, 'POST', 'expense-repeats', { branchId, category: 'utilities', payeeId: null, amount: '40', note: 'Power', everyMonths: 1, nextOn: today });
  const worker = new Worker({ db, mailer: { send: async () => true, retry: async () => undefined }, messages: t.messages, files: new DiskFileStore(filesDir), backupsDir: join(filesDir, 'kept'), live: t.live, appUrl: 'https://app.test', logger: pino({ level: 'silent' }) });
  await db.system({ requestId: 'test' }, (call) => call('sys.expenses_repeat'));
  const list = await ok(owner, 'POST', `branches/${branchId}/expenses/search`, { from: today, to: today, text: 'Power' });
  expect(list.rows).toMatchObject([{ source: 'repeat', status: 'open', due: '40.00' }]);
  expect((await ok(owner, 'GET', `branches/${branchId}/expense-repeats`))[0].nextOn > today).toBe(true);
  await worker.stop();
});

it('has no attendance until the Super Admin gives it', async () => {
  expect(await ok(nurse, 'GET', 'my/attendance')).toEqual({ on: false });
  expect((await code(owner, 'GET', 'team'))[0]).toBe(403);
  await giveModules(owning, run, 'attendance', 'payroll');
  expect((await ok(owner, 'GET', 'team')).people.map((p: { name: string }) => p.name)).toContain('Nadia Nurse');
  await ok(owner, 'PUT', `team/${nurseId}`, work());
  expect(await ok(nurse, 'GET', 'my/attendance')).toMatchObject({ on: true, may: 'in', agreed: false, selfie: true, location: true });
});

it('checks in once, with a picture and a place that only the person and their manager see', async () => {
  await ok(owner, 'PUT', `branches/${branchId}/place`, { place: { lat: 40, lng: -3, radius: 100 } });
  const file = await ok(nurse, 'POST', 'files', await picture()), check = { lat: 40.0001, lng: -3, accuracy: 12.4, fileId: file.id, note: '', agreed: true };
  const race = await Promise.all(Array.from({ length: 4 }, () => code(nurse, 'POST', 'my/attendance/in', { ...check, fileId: null, note: 'No camera' })));
  expect(race.filter(([s]) => s === 200)).toHaveLength(1);
  expect(await ok(nurse, 'POST', 'my/attendance/out', check)).toMatchObject({ may: 'in' });
  const mine = await ok(nurse, 'GET', `my/month?month=${thisMonth}`), shift = mine.shifts[0];
  expect(shift).toMatchObject({ in: { photo: false, note: 'No camera' }, out: { photo: true, away: false } });
  for (const as of [nurse, owner]) expect((await ask(as, 'GET', `shifts/${shift.id}/photo/out`)).headers.get('content-type')).toContain('image/jpeg');
  const desk = (await ok(owner, 'GET', `branches/${branchId}/attendance/day?day=${today}`)).people;
  expect(desk).toMatchObject([{ name: 'Nadia Nurse', shifts: [{ id: shift.id }] }]);
  expect(await code(nurse, 'GET', `branches/${branchId}/attendance/day?day=${today}`)).toEqual([403, 'permission_denied']);
});

it('asks for leave, answers it, and pays a month', async () => {
  const year = Number(thisMonth.slice(0, 4)) + 1, { balances } = await ok(nurse, 'GET', `my/month?month=${year}-03`), typeId = balances[0].typeId;
  const { id } = await ok(nurse, 'POST', 'my/leave', { typeId, firstDay: `${year}-03-08`, lastDay: `${year}-03-10`, halfDay: false, note: 'Quill wedding' });
  const [asked] = (await ok(owner, 'GET', `branches/${branchId}/leave?year=${year}`)).asked;
  expect(asked).toMatchObject({ id, name: 'Nadia Nurse', appointments: 0 });
  await ok(owner, 'POST', `leave/${id}/answer`, { version: asked.version, answer: 'approve', note: '' });
  expect((await ok(nurse, 'GET', `my/month?month=${year}-03`)).leaves[0]).toMatchObject({ status: 'approved' });

  await ok(owner, 'PUT', `team/${nurseId}/pay`, { version: null, kind: 'monthly', rate: '1000', overtimeRate: '', extraDays: false, additions: [], deductions: [{ name: 'Insurance', amount: '10' }] });
  await ok(owner, 'POST', 'pay-extras', { userId: nurseId, month: '2025-03', kind: 'bonus', amount: '2000', note: '' });
  const month = `branches/${branchId}/payroll?month=2025-03`, draft = await ok(owner, 'GET', month);
  expect(draft).toMatchObject({ status: 'draft', net: '1990.00', people: [{ days: { worked: 0 } }] }); // never came: only the bonus, less the insurance
  await ok(owner, 'POST', `branches/${branchId}/payroll`, { month: '2025-03' });
  expect(await code(owner, 'POST', 'pay-extras', { userId: nurseId, month: '2025-03', kind: 'bonus', amount: '1', note: '' })).toEqual([422, 'month_closed']);
  const run1 = (await ok(owner, 'GET', month)).run;
  await ok(owner, 'POST', `payroll/${run1.id}/pay`, { version: run1.version, day: today, methodId });
  const [slip] = await ok(nurse, 'GET', 'my/payslips');
  expect(await ok(nurse, 'GET', `payslips/${slip.id}`)).toMatchObject({ net: '1990.00', paidOn: today, name: 'Nadia Nurse' });
  expect(await code(nurse, 'GET', month)).toEqual([403, 'permission_denied']);
  const { rows } = await ok(owner, 'POST', `branches/${branchId}/expenses/search`, { from: today, to: today, category: 'salaries' });
  expect(rows).toMatchObject([{ amount: '1990.00', source: 'payroll', note: 'Salaries March 2025' }]);
  const march = 'from=2025-03-01&to=2025-03-31', sums = await ok(owner, 'GET', `reports/attendance?${march}`), daily = await ok(owner, 'GET', `reports/attendance?${march}&personId=${nurseId}`);
  expect([sums.days, sums.rows.some((x: { id: string }) => x.id === nurseId), daily.rows.length]).toEqual([null, true, sums.rows.length]);
  expect(await ok(owner, 'POST', 'reports/export', { report: 'team_attendance', from: '2025-03-01', to: '2025-03-31', personId: nurseId })).toEqual(daily);
  expect(await code(nurse, 'GET', `reports/attendance?${march}`)).toEqual([403, 'permission_denied']);
  expect(await ok(owner, 'POST', 'reports/export', { report: 'salaries', from: '2025-03-01', to: '2025-03-31', branchId })).toMatchObject({ status: 'paid' });
  expect(t.log.join('')).not.toMatch(/quill|Nadia/i);
});
