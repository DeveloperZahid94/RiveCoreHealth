import { randomInt, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ItemStock, StockItem } from '@rivecore/contracts';
import { addTestClinic, openTestClinic, removeTestData } from '../../../tools/db/test-data.mjs';
import { Database } from './infrastructure/database/db';
import { startApp } from './testing';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Stock over HTTP, with many requests at once (Phase 7 exit). */
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 8);
const run = randomUUID().slice(0, 8);
let t: Awaited<ReturnType<typeof startApp>>, owner: string, doctor: string, pharmacist: string, branchId: string, main: string, shelf: string, patientId: string, methodId: string;

const ask = (who: string, method: string, path: string, body?: unknown, key: string = randomUUID()) => t.request(method, `/api/v1/staff/${path}`, who, body, { 'idempotency-key': key });
const ok = async (who: string, method: string, path: string, body?: unknown, key?: string) => {
  const res = await ask(who, method, path, body, key);
  const answer = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(answer)}`);
  return answer;
};
const code = async (who: string, method: string, path: string, body?: unknown, key?: string) => {
  const res = await ask(who, method, path, body, key);
  return [res.status, res.status === 204 ? null : (await res.json()).error?.code] as [number, string | undefined];
};
const newItem = async (name: string, more: object = {}) => (await ok(owner, 'POST', 'items', { kind: 'medicine', name, genericName: '', strength: '', form: '', medicineCode: null, prescriptionOnly: false, unit: 'tablet', price: '0.50', reorderLevel: '', ...more })).id as string;
const receive = (itemId: string, quantity: string, number: string, expiresOn = '2031-01-01') =>
  ok(owner, 'POST', 'stock/receipts', { locationId: main, supplierId: null, reference: '', note: '', lines: [{ itemId, quantity, cost: '10', number, expiresOn, price: '' }] });
const sale = (itemId: string, quantity: string) => ({ locationId: main, patientId: null, payment: { methodId, reference: '' }, lines: [{ itemId, quantity, overrideReason: '' }] });
const stock = (itemId: string): Promise<ItemStock> => ok(owner, 'GET', `branches/${branchId}/stock/${itemId}`);
const day = (add: number) => new Date(Date.now() + add * 86_400_000).toISOString().slice(0, 10);
const signIn = async (link: string) => (await (await t.request('POST', '/api/v1/auth/staff/set-password', undefined, { token: link, password: 'copper lantern drift' })).json()).session.accessToken;

beforeAll(async () => {
  t = await startApp(db);
  const url = process.env['DATABASE_MIGRATION_URL'] as string;
  owner = await signIn(await addTestClinic(url, { run, categories: ['general_practice'] }));
  const links = await openTestClinic(url, run);
  [doctor, pharmacist] = [await signIn(links.doctor), await signIn(links.pharmacist)];
  branchId = (await ok(owner, 'GET', 'branches'))[0].id;
  main = (await ok(owner, 'GET', 'inventory/options')).locations[0].id;
  shelf = (await ok(owner, 'POST', 'locations', { branchId, name: 'Shelf', kind: 'room' })).id;
  methodId = (await ok(pharmacist, 'GET', 'billing/options')).methods[0].id;
  patientId = (await ok(owner, 'POST', 'patients', { fullName: 'Petra Quill', sex: 'female', birthDate: '1990-05-01', birthEstimated: false, phone: '+1 555 7771', email: '', address: '', branchId })).id;
});
afterAll(async () => {
  await Promise.all([t?.close(), db.close()]);
  await removeTestData(process.env['DATABASE_MIGRATION_URL'] as string);
});

it('gives the last unit to one person only', async () => {
  const item = await newItem('Last Tablet');
  await receive(item, '1', 'L1');
  const race = await Promise.all(Array.from({ length: 6 }, () => code(pharmacist, 'POST', 'sales', sale(item, '1'))));
  expect(race.filter(([status]) => status === 201)).toHaveLength(1);
  expect(race.filter(([, c]) => c === 'insufficient_stock')).toHaveLength(5);
  expect((await stock(item)).quantity).toMatch(/^0(\.0+)?$/);

  // The same sale sent twice is one sale.
  await receive(item, '5', 'L2');
  const key = randomUUID(), twice = await Promise.all(Array.from({ length: 5 }, () => ok(pharmacist, 'POST', 'sales', sale(item, '2'), key)));
  expect(new Set(twice.map((a) => a.id)).size).toBe(1);
  expect((await stock(item)).quantity).toMatch(/^3(\.0+)?$/);
});

it('dispenses a prescription once, with an invoice line, however often it is sent', async () => {
  const item = await newItem('Coughless', { prescriptionOnly: true });
  await receive(item, '30', 'C1');
  const { id: visit } = await ok(doctor, 'POST', 'encounters', { patientId, branchId });
  const rx = await ok(doctor, 'PUT', `encounters/${visit}/prescription`, { version: null, note: '', items: [{ itemId: item, name: 'Coughless', dose: '1 tablet', route: 'oral', frequency: 'twice_daily', durationDays: 5, quantity: '10', instructions: '', overrideReason: '' }] });
  await ok(doctor, 'POST', `prescriptions/${rx.id}/issue`, { version: rx.version });
  expect(await ok(pharmacist, 'GET', `branches/${branchId}/dispense-queue`)).toMatchObject([{ id: rx.id, medicines: 1 }]);
  const work = await ok(pharmacist, 'GET', `prescriptions/${rx.id}/dispense/${main}`);
  const line = work.lines[0], option: StockItem = line.options[0];
  expect([line.left, option.id]).toEqual([expect.stringMatching(/^10(\.0+)?$/), item]);
  // Prescription only: not over the counter.
  expect(await code(pharmacist, 'POST', 'sales', sale(item, '1'))).toEqual([422, 'rx_required']);

  const give = { locationId: main, lines: [{ prescriptionItemId: line.id, itemId: item, quantity: '10', substitutionReason: '', overrideReason: '' }] }, key = randomUUID();
  const same = await Promise.all(Array.from({ length: 5 }, () => ok(pharmacist, 'POST', `prescriptions/${rx.id}/dispense`, give, key)));
  expect(new Set(same.map((a) => a.id)).size).toBe(1);
  expect((await code(pharmacist, 'POST', `prescriptions/${rx.id}/dispense`, give))[0]).toBeGreaterThanOrEqual(400);
  expect((await stock(item)).quantity).toMatch(/^20(\.0+)?$/);
  expect(await ok(pharmacist, 'GET', `invoices/${same[0].invoiceId}`)).toMatchObject({ total: '5.00', patient: { id: patientId } });
  expect(await ok(pharmacist, 'GET', `branches/${branchId}/dispense-queue`)).toEqual([]);
});

it('keeps balances and ledger the same through a random day', async () => {
  const items = await Promise.all(['Mix A', 'Mix B', 'Mix C'].map((n) => newItem(n)));
  await Promise.all(items.flatMap((i) => [receive(i, '40', 'M1', '2030-01-01'), receive(i, '40', 'M2', '2031-01-01')]));
  const sold: { id: string }[] = [], unexpected: unknown[] = [];
  const act = async () => {
    const item = items[randomInt(items.length)], quantity = String(randomInt(1, 9));
    const [batch] = (await stock(item)).batches;
    const answer = await [
      async () => { const r = await ask(pharmacist, 'POST', 'sales', sale(item, quantity)); if (r.ok) sold.push(await r.clone().json()); return r; },
      () => ask(owner, 'POST', 'stock/transfers', { locationId: main, toLocationId: shelf, note: '', lines: items.map((itemId) => ({ itemId, quantity: '2' })) }),
      () => ask(owner, 'POST', 'stock/transfers', { locationId: shelf, toLocationId: main, note: '', lines: [{ itemId: item, quantity }] }),
      () => ask(owner, 'POST', 'stock/adjustments', { locationId: main, reason: 'count', note: 'Counted', lines: [{ batchId: batch?.id ?? randomUUID(), quantity }] }),
      () => ask(owner, 'POST', 'stock/adjustments', { locationId: main, reason: 'damaged', note: 'Dropped', lines: [{ batchId: batch?.id ?? randomUUID(), quantity: '1' }] }),
      () => receive(item, quantity, `M${randomInt(1, 4)}`).then(() => null),
      async () => {
        const last = sold.pop();
        if (!last) return null;
        const { items: lines } = await ok(pharmacist, 'GET', `dispensations/${last.id}`);
        return ask(pharmacist, 'POST', `dispensations/${last.id}/returns`, { reason: 'Not needed', lines: [{ id: lines[0].id, quantity: '1' }] });
      },
    ][randomInt(7)]();
    // Too little stock is an answer; an error of the server or a deadlock is not.
    if (answer && answer.status >= 500) unexpected.push([answer.status, await answer.text()]);
  };
  for (let round = 0; round < 15; round++) await Promise.all(Array.from({ length: 8 }, act));
  expect([unexpected, t.log.filter((l) => l.includes('Unhandled'))]).toEqual([[], []]);
  expect(await db.system({ requestId: 'test' }, (call) => call<number>('sys.stock_check'))).toBe(0);
  for (const i of items) for (const b of (await stock(i)).batches) expect(Number(b.quantity)).toBeGreaterThan(0);
  const { rows } = await ok(owner, 'GET', `reports/movement?from=${day(-2)}&to=${day(2)}`);
  for (const r of rows) expect(Number(r.opening) + Number(r.received) - Number(r.sold) + Number(r.moved) + Number(r.adjusted) - Number(r.returned)).toBeCloseTo(Number(r.closing), 2);
}, 60_000);
