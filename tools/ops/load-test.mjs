#!/usr/bin/env node
/**
 * Is it still fast in a full clinic? (docs 6.9, 11.8)
 *   node tools/ops/load-test.mjs fill       one clinic with 100,000 patients and two years of work, and 40 ordinary ones
 *   node tools/ops/load-test.mjs run        40 people at work for a minute, against the targets of docs 1.6
 *   node tools/ops/load-test.mjs clear      removes these clinics, and times the deletion of a large one
 * Everyone does a round of seven requests, waits PAUSE (5) seconds and starts again. PEOPLE, SECONDS and PAUSE change it.
 * Only ever on a trial installation of your own (docs 11.1): DATABASE_MIGRATION_URL, BASE_URL and its APP_URL.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { addTestClinic, openTestClinic, removeTestData } from '../db/test-data.mjs';

const url = process.env.DATABASE_MIGRATION_URL, base = process.env.BASE_URL, notes = join(tmpdir(), 'rivecore-load.json');
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('DATABASE_MIGRATION_URL must be a database on this computer');
const PASSWORD = 'copper lantern drift';
const enter = async (path, body) => {
  const res = await fetch(`${base}/api/v1/auth/staff/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: process.env.APP_URL ?? base, 'X-RiveCore-Client': '1' }, body: JSON.stringify({ password: PASSWORD, ...body }) });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return (await res.json()).session.accessToken;
};
const step = async (name, work) => { const t = Date.now(), r = await work(); console.log(`${name}: ${((Date.now() - t) / 1000).toFixed(1)} s`); return r; };

/** Patients, appointments, invoices and payments of one clinic, straight into the tables: through the functions it would take hours. */
async function work(db, run, { patients, doctors, days }) {
  const { rows: [{ tenant, owner, branch }] } = await db.query(`SELECT t.id AS tenant, u.id AS owner, b.id AS branch FROM core.tenants t JOIN core.users u ON u.tenant_id = t.id AND starts_with(u.email, 'owner-') JOIN core.branches b ON b.tenant_id = t.id WHERE t.slug = $1`, [`test-${run}`]);
  await db.query(`SELECT set_config('app.tenant_id', $1, false), set_config('app.user_id', $2, false)`, [tenant, owner]);
  const call = async (fn, ...args) => Object.values((await db.query(`SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args)).rows[0])[0];
  for (let i = 1; i < doctors; i++) {
    const { id } = await call('app.staff_save', null, null, { fullName: `Doctor ${i}`, email: `doctor${i}-${run}@example.test`, roles: ['doctor'], branchIds: [branch] }, createHash('sha256').update(randomBytes(32)).digest());
    const p = await call('app.practitioner_save', id, null, { title: 'Dr', registrationNo: null, portalVisible: true, active: true, specialties: ['general_dentistry'], services: null });
    await call('app.schedule_set', p.id, p.version, branch, JSON.stringify([1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, from: '08:00', to: '18:00', roomId: null }))));
  }
  await db.query(`UPDATE core.users SET status = 'active' WHERE tenant_id = $1`, [tenant]);
  const first = `(ARRAY['Maria','Omar','Aisha','John','Fatima','Peter','Lena','Yusuf','Chen','Priya','Carlos','Sofia','Ivan','Grace','Noah','Zara','Hugo','Mina','Paul','Eva'])[1 + (i * 7) % 20]`;
  const last = `(ARRAY['Lopez','Hassan','Smith','Khan','Meyer','Rossi','Tanaka','Novak','Silva','Dubois','Olsen','Kaya','Patel','Garcia','Nowak','Weber','Ali','Brown','Costa','Jansen','Popov','Santos','Lind','Haddad','Moreau'])[1 + (i / 20) % 25] || (ARRAY['','son','ova','man','field'])[1 + (i / 500) % 5]`;
  await db.query(`INSERT INTO patient.patients (tenant_id, branch_id, mrn, full_name, sex, birth_date, phone, created_by)
    SELECT $1, $2, 'P-' || lpad(i::text, 6, '0'), ${first} || ' ' || ${last}, CASE WHEN i % 2 = 0 THEN 'female' ELSE 'male' END, date '1935-01-01' + (i * 37) % 32000, '+1 555 ' || 1000000 + i, $3 FROM generate_series(1, $4::int) i`, [tenant, branch, owner, patients]);
  // Every doctor sees 24 people a day, 20 minutes each. Up to yesterday they came; the next 30 days are booked, with every third place free.
  const [{ id: service }] = await call('app.service_list');
  await db.query('BEGIN');
  await db.query(`SELECT set_config('app.moving_clinic', 'on', true)`); // issued invoices, with their lines, in one go
  await db.query(`CREATE TEMP TABLE seen ON COMMIT DROP AS
    SELECT uuidv7() AS id, d, w.id AS doctor, d::timestamp AT TIME ZONE 'UTC' + interval '8 hours' + slot * interval '25 minutes' AS at, d < current_date AS past, row_number() OVER () AS n
      FROM (SELECT current_date + o AS d FROM generate_series(-${Number(days)}, 30) o) z CROSS JOIN generate_series(0, 23) AS slot
      CROSS JOIN (SELECT (l ->> 'id')::uuid AS id FROM jsonb_array_elements(app.practitioner_list()) l) w
     WHERE d < current_date OR slot % 3 <> 0`);
  await db.query(`CREATE TEMP TABLE who ON COMMIT DROP AS SELECT id, row_number() OVER () AS n FROM patient.patients WHERE tenant_id = '${tenant}'`);
  await db.query('CREATE INDEX ON who (n)');
  // Without statistics, checking each row against its patient can walk through the whole clinic.
  await db.query('ANALYZE seen, who, patient.patients');
  await db.query(`INSERT INTO sched.appointments (id, tenant_id, branch_id, patient_id, practitioner_id, service_id, starts_at, ends_at, busy, status, created_by)
    SELECT s.id, $1, $2, who.id, s.doctor, '${service}', s.at, s.at + interval '20 minutes', tstzrange(s.at, s.at + interval '20 minutes'), CASE WHEN past THEN 'completed' ELSE 'booked' END, $3
      FROM seen s JOIN who ON who.n = 1 + (s.n * 7919) % ${Number(patients)}`, [tenant, branch, owner]);
  await db.query(`CREATE TEMP TABLE bills ON COMMIT DROP AS SELECT uuidv7() AS id, uuidv7() AS paid, a.patient_id, a.practitioner_id, a.service_id, a.starts_at, row_number() OVER (ORDER BY a.starts_at) AS n FROM sched.appointments a WHERE a.tenant_id = '${tenant}' AND a.status = 'completed'`);
  await db.query(`INSERT INTO bill.invoices (id, tenant_id, branch_id, patient_id, kind, practitioner_id, status, number, day, issued_at, issued_by, head, taxes_included, gross, net, tax, total, paid, created_by, created_at)
    SELECT id, $1, $2, patient_id, 'other', practitioner_id, 'issued', 'L-' || n, starts_at::date, starts_at, $3, '{}', false, 50, 50, 5, 55, CASE WHEN n % 20 = 0 THEN 0 ELSE 55 END, $3, starts_at FROM bills`, [tenant, branch, owner]);
  await db.query(`INSERT INTO bill.invoice_items (tenant_id, invoice_id, position, source, service_id, practitioner_id, name, quantity, unit_price, tax_rate, net, tax, total)
    SELECT $1, id, 1, 'service', service_id, practitioner_id, 'Consultation', 1, 50, 10, 50, 5, 55 FROM bills`, [tenant]);
  await db.query(`INSERT INTO bill.payments (id, tenant_id, branch_id, patient_id, number, day, method_id, method_name, amount, head, idempotency_key, created_by, created_at)
    SELECT b.paid, $1, $2, b.patient_id, 'LR-' || n, starts_at::date, m.id, m.name, 55, '{}', gen_random_uuid(), $3, starts_at FROM bills b CROSS JOIN (SELECT id, name FROM bill.payment_methods WHERE tenant_id = $1 ORDER BY id LIMIT 1) m WHERE n % 20 <> 0`, [tenant, branch, owner]);
  await db.query('INSERT INTO bill.payment_allocations (tenant_id, payment_id, invoice_id, amount) SELECT $1, paid, id, 55 FROM bills WHERE n % 20 <> 0', [tenant]);
  await db.query('COMMIT');
}

async function fill() {
  const run = `load-${randomUUID().slice(0, 6)}`, db = new pg.Client({ connectionString: url });
  await db.connect();
  await enter('set-password', { token: await addTestClinic(url, { run, planCode: 'multi_branch' }) });
  await enter('set-password', { token: (await openTestClinic(url, run)).receptionist });
  await step('The large clinic', () => work(db, run, { patients: 100_000, doctors: 20, days: 730 }));
  await step('40 ordinary clinics', async () => {
    for (let i = 0; i < 40; i++) {
      const r = `${run}-${i}`;
      await addTestClinic(url, { run: r });
      await db.query(`UPDATE core.users SET status = 'active' WHERE email = $1`, [`owner-${r}@example.test`]);
      await openTestClinic(url, r);
      await work(db, r, { patients: 2000, doctors: 2, days: 180 });
    }
  });
  await db.end();
  writeFileSync(notes, JSON.stringify({ run }));
  console.log('Give the database a minute for its statistics (autovacuum), or run ANALYZE.');
}

async function load() {
  const saved = JSON.parse(readFileSync(notes, 'utf8')), PEOPLE = Number(process.env.PEOPLE ?? 40), SECONDS = Number(process.env.SECONDS ?? 60), PAUSE = 1000 * Number(process.env.PAUSE ?? 5), times = new Map(), failed = new Map();
  let sent = 0;
  const ask = async (name, person, token, method, path, body, key) => {
    const t = performance.now();
    const res = await fetch(`${base}/api/v1/${path}`, { method, headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { 'content-type': 'application/json' }), ...(key && { 'idempotency-key': key }), 'x-forwarded-for': `10.1.0.${person}` }, body: body && JSON.stringify(body) });
    const text = await res.text();
    sent++;
    if (!times.has(name)) times.set(name, []);
    times.get(name).push(performance.now() - t);
    // Two people may want the same time: the answer is a conflict, as it should be.
    if (!res.ok && res.status !== 409) failed.set(`${name} ${res.status}`, (failed.get(`${name} ${res.status}`) ?? 0) + 1);
    return res.ok && text ? JSON.parse(text) : null;
  };
  saved.ownerAccess = await enter('sign-in', { email: `owner-${saved.run}@example.test` });
  saved.deskAccess = await enter('sign-in', { email: `receptionist-${saved.run}@example.test` });
  const branch = (await ask('x', 250, saved.ownerAccess, 'GET', 'staff/branches'))[0].id, day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10), any = (list) => list[Math.floor(Math.random() * list.length)];
  const names = ['mar', 'lopez', 'maria lopez', 'khan', 'yus', 'P-0500', '5551042', '1023456', 'grace weberson', 'zzz', 'smith', 'p'], until = Date.now() + SECONDS * 1000;
  times.clear();
  await Promise.all(Array.from({ length: PEOPLE }, async (_, i) => {
    const owner = i % 10 === 0, get = (name, path) => ask(name, i + 1, owner ? saved.ownerAccess : saved.deskAccess, 'GET', path), post = (name, path, body, key) => ask(name, i + 1, saved.deskAccess, 'POST', path, body, key);
    await new Promise((r) => setTimeout(r, Math.random() * PAUSE));
    while (Date.now() < until) {
      const found = (await post('search', 'staff/patients/search', { text: any(names) }))?.rows;
      const calendar = await get('calendar, one day', `staff/branches/${branch}/calendar?from=${day(Math.floor(Math.random() * 30))}&days=1`);
      if (owner) {
        await get('dashboard', `staff/branches/${branch}/dashboard`);
        await get('report: revenue, a month', `staff/reports/revenue?from=${day(-31)}&to=${day(-1)}&branchId=${branch}`);
        await get('report: outstanding', `staff/reports/outstanding?branchId=${branch}`);
        await get('calendar, one week', `staff/branches/${branch}/calendar?from=${day(0)}&days=7`);
      } else if (found?.length && calendar) {
        const patient = any(found), who = any(calendar.practitioners.filter((p) => p.serviceIds.length));
        await get('patient', `staff/patients/${patient.id}`);
        await get('queue', `staff/branches/${branch}/queue`);
        const service = who.serviceIds[0], slots = await get('free times, a week', `staff/branches/${branch}/availability?serviceId=${service}&practitionerId=${who.id}&from=${day(1 + Math.floor(Math.random() * 20))}&days=7`);
        if (slots?.length) { const s = any(slots); await post('book', 'staff/appointments', { branchId: branch, patientId: patient.id, practitionerId: who.id, serviceId: service, roomId: s.roomId, day: s.day, time: s.time, note: null, overbook: false }, randomUUID()); }
        await post('invoices, unpaid', 'staff/invoices/search', { branchId: branch, view: 'unpaid', text: null });
      }
      await new Promise((r) => setTimeout(r, PAUSE * (0.5 + Math.random())));
    }
  }));
  const target = { search: 300, 'calendar, one day': 500 }, at = (l, p) => Math.round(l[Math.min(l.length - 1, Math.floor(l.length * p))]);
  let good = !failed.size;
  console.log(`${PEOPLE} people, ${SECONDS} s, ${Math.round(sent / SECONDS)} requests a second`);
  console.table(Object.fromEntries([...times].map(([name, l]) => {
    l.sort((a, b) => a - b);
    if (target[name] && at(l, 0.95) >= target[name]) good = false;
    return [name, { requests: l.length, 'p50 ms': at(l, 0.5), 'p95 ms': at(l, 0.95), 'max ms': Math.round(l.at(-1)), 'target p95': target[name] ?? '' }];
  })));
  if (failed.size) console.log('Failed:', Object.fromEntries(failed));
  console.log(good ? 'Within the targets.' : 'NOT within the targets.');
  if (!good) process.exitCode = 1;
}

if (process.argv[2] === 'fill') await fill();
else if (process.argv[2] === 'run') await load();
else if (process.argv[2] === 'clear') await step('Removed', () => removeTestData(url));
else console.error('Usage: load-test.mjs fill | run | clear');
