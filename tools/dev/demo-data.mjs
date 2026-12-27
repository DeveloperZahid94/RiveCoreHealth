#!/usr/bin/env node
/**
 * npm run demo: a demo clinic with branches, staff, hours, prices, invented patients and appointments, and a demo Super Admin.
 * The sign-in page offers these accounts in development. Run it again to repair their sign-in;
 * clinic data that is already there is left alone. Local databases only: the password is public.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import argon2 from 'argon2';
import pg from 'pg';

const root = resolve(import.meta.dirname, '..', '..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const url = process.env.DATABASE_MIGRATION_URL ?? '';
if (process.env.NODE_ENV === 'production' || !['localhost', '127.0.0.1'].includes(URL.parse(url)?.hostname)) {
  console.error('Demo data is only for a local database.');
  process.exit(1);
}
const accounts = JSON.parse(readFileSync(join(root, 'libs/web/auth/src/dev/demo-accounts.json'), 'utf8'));
const link = () => randomBytes(32); // invitations nobody receives

const db = new pg.Client({ connectionString: url });
await db.connect();
const one = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0];
const call = (fn, ...args) => one(`SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args);
const as = (setting, id) => db.query('SELECT set_config($1, $2, true)', [setting, id]);

/** Invented people. Added once, when the demo clinic has no patients. */
async function addPatients() {
  const tenant = await one(`SELECT id FROM core.tenants WHERE slug = 'demo'`);
  if (await one('SELECT id FROM patient.patients WHERE tenant_id = $1 LIMIT 1', [tenant])) return 0;
  await as('app.tenant_id', tenant);
  const user = (email) => one('SELECT id FROM core.users WHERE tenant_id = $1 AND email = $2', [tenant, email]);
  await as('app.user_id', await user('dentist@demo.test')); // may register and record clinical facts
  const branchId = (await call('app.branch_list'))[0].id;
  const people = [
    ['Maria Lopez', 'female', '1990-05-01', [['allergy', 'Penicillin', 'Rash', 'severe'], ['condition', 'Asthma', 'Since childhood'], ['medication', 'Salbutamol inhaler', 'When needed']]],
    ['Omar Hassan', 'male', '1958-11-23', [['condition', 'Type 2 diabetes', 'Since 2012'], ['condition', 'High blood pressure'], ['medication', 'Metformin 500 mg', 'Twice a day'], ['alert', 'Hard of hearing']]],
    ['Lily Chen', 'female', '2019-08-14', 'none', [{ fullName: 'Wei Chen', relation: 'Father', phone: '+1 555 0203', guardian: true }]],
    ['John Smith', 'male', '1975-02-28', [['allergy', 'Latex', 'Itching', 'mild'], ['social', 'Smokes', '10 a day']]],
    ['Aisha Khan', 'female', '1984-07-09', 'none'],
    ['Paul Dupont', 'male', '1949-01-30', [['alert', 'Needs a wheelchair'], ['surgery', 'Hip replacement', '2021'], ['medication', 'Warfarin', 'As directed']]],
    ['Nora Okafor', 'female', '2001-12-05', []],
    ['Lucas Silva', 'male', '2025-10-18', 'none', [{ fullName: 'Ana Silva', relation: 'Mother', phone: '+1 555 0208', guardian: true }]],
  ];
  for (const [i, [fullName, sex, birthDate, health, contacts = []]] of people.entries()) {
    const { id } = await call('app.patient_save', null, null, { branchId, fullName, sex, birthDate, birthEstimated: false, phone: `+1 555 020${i + 1}`, email: `${fullName.toLowerCase().replace(' ', '.')}@patients.demo.test`, address: `${10 + i} Example Street`, contacts });
    if (health === 'none') await call('app.no_known_allergies_set', id, true);
    else for (const [kind, name, detail = null, severity = null] of health) await call('app.health_item_save', id, null, null, { kind, name, detail, severity });
    if (i % 2 === 0) await call('app.consent_record', id, { kind: 'treatment', givenOn: '2026-12-01', givenBy: contacts[0]?.fullName ?? null, documentId: null });
  }
  return people.length;
}

/** Today and the next week at the front desk. Added again when nothing is planned any more. */
async function addAppointments() {
  const tenant = await one(`SELECT id FROM core.tenants WHERE slug = 'demo'`);
  await as('app.tenant_id', tenant);
  await as('app.user_id', await one(`SELECT id FROM core.users WHERE tenant_id = $1 AND email = 'owner@demo.test'`, [tenant])); // may book outside working hours
  const branchId = (await call('app.branch_list')).find((b) => b.name === 'Main')?.id;
  if (!branchId) return 0;
  const { today, practitioners } = await call('app.calendar_get', branchId, new Date().toISOString().slice(0, 10), 1);
  if (await one('SELECT id FROM sched.appointments WHERE tenant_id = $1 AND starts_at >= $2::date LIMIT 1', [tenant, today])) return 0;
  const patients = (await db.query(`SELECT id FROM patient.patients WHERE tenant_id = $1 AND status = 'active' AND merged_into IS NULL ORDER BY mrn LIMIT 8`, [tenant])).rows.map((p) => p.id);
  const who = practitioners.filter((p) => p.active && p.serviceIds.length);
  if (!who.length || patients.length < 3) return 0;
  const day = (n) => new Date(Date.parse(today) + n * 86_400_000).toISOString().slice(0, 10), times = ['09:00', '10:15', '11:30', '14:00', '15:30', '16:45'], ids = [];
  for (let d = 0; d < 7; d++) {
    if (d && [0, 6].includes(new Date(day(d)).getUTCDay())) continue; // today always has some
    for (const [i, time] of times.entries()) {
      const p = who[i % who.length];
      ids.push(await call('app.appointment_book', randomUUID(), { branchId, patientId: patients[(i + d) % patients.length], practitionerId: p.id, serviceId: p.serviceIds[(i + d) % p.serviceIds.length], roomId: null, day: day(d), time, note: null, overbook: true }));
    }
  }
  await call('app.appointment_confirm', ids[1]);
  await call('app.appointment_check_in', ids[0]);
  await call('app.appointment_check_in', ids[1]);
  await call('app.walk_in_create', randomUUID(), { branchId, patientId: patients.at(-1), practitionerId: null, serviceId: null, note: 'Toothache since yesterday' });
  for (const [i, reason, inDays] of [[0, 'Six-month dental check', -3], [2, 'Yearly health check', 20]]) await call('app.recall_save', null, null, { branchId, patientId: patients[i], practitionerId: null, reason, dueOn: day(inDays) });
  return ids.length;
}

/** The clinic, set up through the same functions the app uses. */
async function addClinic() {
  const tenant = (await call('plat.tenant_create', {
    name: 'Demo Family & Dental Clinic', slug: 'demo', categories: ['dental', 'general_practice'], planCode: 'multi_branch', currency: 'USD', theme: 'teal', trialDays: 30,
    branchName: 'Main', timezone: 'UTC', ownerName: 'Olive Owner', ownerEmail: 'owner@demo.test',
  }, link())).id;
  const owner = await one('SELECT id FROM core.users WHERE tenant_id = $1', [tenant]);
  await db.query(`UPDATE core.users SET status = 'active' WHERE id = $1`, [owner]);
  await as('app.tenant_id', tenant);
  await as('app.user_id', owner);

  await call('app.settings_update', (await call('app.settings_get')).version, 'profile',
    { name: 'Demo Family & Dental Clinic', theme: 'teal', phone: '+1 555 0100', email: 'hello@demo.test' });
  const main = (await call('app.branch_list'))[0].id;
  const west = (await call('app.branch_save', null, null, { name: 'West', timezone: 'UTC', phone: '+1 555 0101' })).id;
  const week = [1, 2, 3, 4, 5].flatMap((weekday) => [{ weekday, from: '09:00', to: '13:00' }, { weekday, from: '14:00', to: '18:00' }]);
  for (const branch of [main, west]) await call('app.branch_hours_set', branch, 1, JSON.stringify(week), '[]');
  const chair = (await call('app.room_save', null, null, main, { name: 'Chair 1', kind: 'dental_chair' })).id;
  const room = (await call('app.room_save', null, null, main, { name: 'Room 1', kind: 'consultation' })).id;

  const prices = { Consultation: '40', 'Follow-up': '25', 'Health check': '90', 'Dental examination': '35', 'Dental X-ray': '30', 'Scaling and polishing': '60', Filling: '80.50', 'Root canal treatment': '320', Crown: '450', Extraction: '70' };
  for (const { id, version, practitioners: _, ...s } of await call('app.service_list')) {
    await call('app.service_save', id, version, { ...s, price: prices[s.name] ?? '50', portalBookable: true, archived: false });
  }

  const person = async (fullName, email, role, branchIds) => (await call('app.staff_save', null, null, { fullName, email, roles: [role], branchIds }, link())).id;
  const clinicians = [
    [await person('Dana Dentist', 'dentist@demo.test', 'doctor', [main]), 'general_dentistry', chair],
    [await person('Gil General', 'doctor@demo.test', 'doctor', [main]), 'general_practice', room],
  ];
  await person('Mona Manager', 'manager@demo.test', 'branch_manager', [main]);
  await person('Rosa Reception', 'reception@demo.test', 'receptionist', [main]);
  await person('Phil Pharmacist', 'pharmacy@demo.test', 'pharmacist', [main]);
  await person('Cora Cashier', 'cashier@demo.test', 'cashier', [main]);
  for (const [user, specialty, roomId] of clinicians) {
    const p = await call('app.practitioner_save', user, null, { title: 'Dr', registrationNo: 'DEMO-1', portalVisible: true, active: true, specialties: [specialty], services: null });
    await call('app.schedule_set', p.id, p.version, main, JSON.stringify(week.map((w) => ({ ...w, roomId }))));
  }
  await call('app.settings_update', (await call('app.setup_get')).version, 'setup', { done: true });
}

try {
  const hash = await argon2.hash(accounts.password, { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 });
  await db.query('BEGIN');
  const admin = (await one('SELECT id FROM core.platform_admins WHERE email = $1', [accounts.platform[0].email]))
    ?? (await call('auth.create_admin', accounts.platform[0].email, 'Demo Super Admin', 'super_admin', link()));
  await db.query(`UPDATE core.platform_admins SET status = 'active' WHERE id = $1`, [admin]);
  await as('app.platform_admin_id', admin);
  const isNew = !(await one(`SELECT id FROM core.tenants WHERE slug = 'demo'`));
  if (isNew) await addClinic();

  // Everyone can sign in at once: no invitation to accept, no lock, no second step.
  const staff = accounts.staff.map((a) => a.email);
  const users = `SELECT u.id FROM core.users u JOIN core.tenants t ON t.id = u.tenant_id WHERE t.slug = 'demo' AND u.email = ANY ($1)`;
  await db.query(`UPDATE core.users SET status = 'active' WHERE id IN (${users})`, [staff]);
  const { rowCount } = await db.query(
    `UPDATE auth.accounts SET password_hash = $2, password_changed_at = now(), failed_count = 0, locked_until = NULL, totp_secret = NULL, totp_confirmed_at = NULL
      WHERE admin_id = $3 OR user_id IN (${users})`, [staff, hash, admin]);
  const patients = await addPatients(), appointments = await addAppointments();
  await db.query('COMMIT');
  console.log(`${isNew ? 'Demo clinic added' : 'The demo clinic was already there; sign-in repaired'}. ${patients} patients and ${appointments} appointments added. ${rowCount} accounts, password: ${accounts.password}`);
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await db.end(); // without COMMIT nothing is kept
}
