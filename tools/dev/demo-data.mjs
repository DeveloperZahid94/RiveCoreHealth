#!/usr/bin/env node
/**
 * npm run demo: a demo clinic with branches, staff, hours and prices, and a demo Super Admin.
 * The sign-in page offers these accounts in development. Run it again to repair their sign-in;
 * clinic data that is already there is left alone. Local databases only: the password is public.
 */
import { randomBytes } from 'node:crypto';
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
  await db.query('COMMIT');
  console.log(`${isNew ? 'Demo clinic added' : 'The demo clinic was already there; sign-in repaired'}. ${rowCount} accounts, password: ${accounts.password}`);
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await db.end(); // without COMMIT nothing is kept
}
