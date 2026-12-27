import { randomInt, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { invoiceTotals, lineAmounts, toMinor } from '@rivecore/domain';
import { addTestClinic, removeTestData } from '../../../tools/db/test-data.mjs';
import { Database } from './infrastructure/database/db';
import { startApp } from './testing';

const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Money over HTTP, with many requests at once (Phase 6 exit). */
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 8);
const run = randomUUID().slice(0, 8);
let t: Awaited<ReturnType<typeof startApp>>, owner: string, branchId: string, patientId: string, methodId: string, taxRateId: string;

const ask = (method: string, path: string, body?: unknown, key: string = randomUUID()) => t.request(method, `/api/v1/staff/${path}`, owner, body, { 'idempotency-key': key });
const ok = async (method: string, path: string, body?: unknown, key?: string) => {
  const res = await ask(method, path, body, key);
  const answer = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(answer)}`);
  return answer;
};
const code = async (method: string, path: string, body?: unknown, key?: string) => {
  const res = await ask(method, path, body, key);
  return [res.status, res.status === 204 ? null : (await res.json()).error?.code];
};
const line = (unitPrice: string, more: object = {}) => ({ serviceId: null, name: 'Dressing', quantity: '1', unitPrice, discount: '0', taxRateId: null, ...more });
const draft = (...items: object[]) => ({ branchId, patientId, practitionerId: null, items, discountReason: 'Test', note: '' });
const issued = async (price: string): Promise<string> => {
  const { id, version } = await ok('POST', 'invoices', draft(line(price)));
  await ok('POST', `invoices/${id}/issue`, { version });
  return id;
};
const payment = (invoiceId: string, amount: string) => ({ branchId, patientId, methodId, amount, reference: '', allocations: [{ invoiceId, amount }] });

beforeAll(async () => {
  t = await startApp(db);
  const link = await addTestClinic(process.env['DATABASE_MIGRATION_URL'] as string, { run, categories: ['general_practice'] });
  owner = (await (await t.request('POST', '/api/v1/auth/staff/set-password', undefined, { token: link, password: 'copper lantern drift' })).json()).session.accessToken;
  branchId = (await ok('GET', 'branches'))[0].id;
  await ok('POST', 'tax-rates', { name: 'VAT', rate: '17.5' });
  const options = await ok('GET', 'billing/options');
  methodId = options.methods[0].id;
  taxRateId = options.taxes[0].id;
  patientId = (await ok('POST', 'patients', { fullName: 'Petra Quill', sex: 'female', birthDate: '1990-05-01', birthEstimated: false, phone: '+1 555 7771', email: '', address: '', branchId })).id;
});
afterAll(async () => {
  await Promise.all([t?.close(), db.close()]);
  await removeTestData(process.env['DATABASE_MIGRATION_URL'] as string);
});

it('takes a payment once, however often it is sent', async () => {
  const id = await issued('100');
  const key = randomUUID();
  const answers = await Promise.all(Array.from({ length: 8 }, () => ok('POST', 'payments', payment(id, '40'), key)));
  expect(new Set(answers.map((a) => a.id)).size).toBe(1);
  expect(await ok('GET', `invoices/${id}`)).toMatchObject({ status: 'partly_paid', paid: '40.00', due: '60.00', payments: [{ amount: '40.00' }] });

  // Different people at once: never more than is open.
  const race = await Promise.all(Array.from({ length: 6 }, () => code('POST', 'payments', payment(id, '25'))));
  expect(race.filter(([status]) => status === 201)).toHaveLength(2);
  expect(race.filter(([, c]) => c === 'payment_too_much')).toHaveLength(4);
  expect(await ok('GET', `invoices/${id}`)).toMatchObject({ due: '10.00' });
});

it('numbers invoices without gaps when many are issued at once', async () => {
  const drafts = await Promise.all(Array.from({ length: 8 }, (_, i) => ok('POST', 'invoices', draft(...(i % 4 === 3 ? [] : [line('10')])))));
  // Every draft twice, and two that cannot be issued.
  await Promise.all([...drafts, ...drafts].map((d) => code('POST', `invoices/${d.id}/issue`, { version: d.version })));
  const { rows } = await ok('POST', 'invoices/search', { branchId, view: 'all', text: '' });
  const numbers = rows.map((r: { number: string }) => Number(r.number.replace('INV-', ''))).sort((a: number, b: number) => a - b);
  expect(numbers).toEqual(Array.from({ length: 7 }, (_, i) => i + 1));
});

it('shows while typing what the database calculates', async () => {
  const settings = await ok('GET', 'settings');
  let version = settings.version;
  for (const taxesIncluded of [false, true]) {
    ({ version } = await ok('PUT', 'settings/billing', { version, discountLimit: 10, taxesIncluded, invoiceNote: '' }));
    for (let n = 0; n < 6; n++) {
      const items = Array.from({ length: 15 }, () => line(`${randomInt(0, 3000)}.${String(randomInt(0, 100)).padStart(2, '0')}`, {
        quantity: randomInt(2) ? String(randomInt(1, 20)) : `${randomInt(0, 9)}.${randomInt(1, 100).toString().padStart(2, '0')}`, discount: randomInt(2) ? `${randomInt(0, 100)}.5%` : '0', taxRateId: randomInt(2) ? taxRateId : null,
      })).map((l) => ({ ...l, discount: l.discount === '100.5%' ? '100%' : l.discount }));
      const { id } = await ok('POST', 'invoices', draft(...items));
      const real = await ok('GET', `invoices/${id}`);
      const mine = items.map((l) => lineAmounts({ ...l, taxRate: l.taxRateId ? '17.5' : '0' }, taxesIncluded));
      expect(real.items.map((i: { net: string; tax: string; total: string }) => [i.net, i.tax, i.total].map(toMinor))).toEqual(mine.map((m) => [m.net, m.tax, m.total]));
      expect(real).toMatchObject(invoiceTotals(mine));
    }
  }
});

it('keeps an issued invoice, and corrects it with a credit note and a refund', async () => {
  const id = await issued('80');
  const before = await ok('GET', `invoices/${id}`);
  expect(await code('PUT', `invoices/${id}`, { ...draft(line('1')), version: before.version })).toEqual([422, 'invoice_locked']);
  await ok('POST', 'payments', payment(id, '80'));
  const paid = await ok('GET', `invoices/${id}`), refund = { invoiceId: id, branchId, methodId, amount: '30', reason: 'Not done', kind: 'refund' };
  const refundPath = `payments/${paid.payments[0].id}/refunds`;
  expect(await code('POST', refundPath, refund)).toEqual([422, 'refund_needs_credit']);
  const credit = { reason: 'Not done', items: [{ itemId: before.items[0].id, amount: '30' }] };
  const race = await Promise.all(Array.from({ length: 4 }, () => code('POST', `invoices/${id}/credit-notes`, credit)));
  expect(race.filter(([s]) => s === 201)).toHaveLength(2); // 30 + 30 of 80
  const back = await Promise.all(Array.from({ length: 4 }, () => code('POST', refundPath, refund)));
  expect(back.filter(([s]) => s === 201)).toHaveLength(2);
  expect(await ok('GET', `invoices/${id}`)).toMatchObject({ total: '80.00', credited: '60.00', paid: '20.00', due: '0.00', status: 'paid', items: before.items.map((i: object) => ({ ...i, credited: '60.00' })) });
});

it('checks what is sent, and keeps names out of addresses and the log', async () => {
  for (const bad of [{ unitPrice: '1.234' }, { unitPrice: '-5' }, { quantity: '0' }, { quantity: '1e3' }, { discount: '101%' }]) expect(await code('POST', 'invoices', draft(line('5', bad)))).toEqual([400, 'invalid_input']);
  expect((await t.request('POST', '/api/v1/staff/payments', owner, payment(randomUUID(), '5'))).status).toBe(400); // no key
  expect((await ok('POST', 'invoices/search', { branchId, view: 'all', text: 'quill' })).rows.length).toBeGreaterThan(0);
  expect(t.log.join('')).not.toMatch(/quill|Dressing/i);
});

it('reports, and remembers what was exported', async () => {
  const today = new Date().toISOString().slice(0, 10), period = `from=${today}&to=${today}`;
  await ok('POST', 'expenses', { branchId, day: today, category: 'rent', amount: '12.50', methodId, note: '' });
  const revenue = await ok('GET', `reports/revenue?${period}`), collections = await ok('GET', `reports/collections?${period}&branchId=${branchId}`), profit = await ok('GET', `reports/profit?${period}`);
  expect(revenue).toMatchObject({ revenue: '180.00', credits: '60.00', refunds: '60.00' }); // 100 + 60 + 20
  expect(collections).toMatchObject({ net: '110.00' }); // 40 + 50 + 80 - 60
  expect(profit).toMatchObject({ profit: '167.50' });
  expect(await ok('GET', 'reports/outstanding')).toMatchObject({ owed: '70.00', patients: 1 });
  expect(await ok('POST', 'reports/export', { report: 'revenue', from: today, to: today })).toEqual(revenue);
  expect(await ok('GET', `branches/${branchId}/billing`)).toMatchObject({ money: { revenueToday: '180.00', outstanding: '70.00' } });
});
