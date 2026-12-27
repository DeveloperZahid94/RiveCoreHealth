/**
 * Test clinics for the API and browser tests, and their removal.
 * Removes what the API and browser tests leave behind: clinics whose web address starts with
 * "test-" and platform admins at @team.rivecore.test. Nothing else is touched. Only ever on a
 * local database: it switches the append-only rule of the audit logs off inside its transaction.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import pg from 'pg';

export const TEST_SLUG = 'test-';
export const TEST_TEAM = '@team.rivecore.test';

const assertLocal = (connectionString) => {
  if (!['localhost', '127.0.0.1'].includes(new URL(connectionString).hostname)) throw new Error('Test data is only for a local database');
};

/** The browser tests start in their own folder and are not loaded as a module, so no import.meta here. */
const workspace = (folder = process.cwd()) => (existsSync(join(folder, 'nx.json')) || dirname(folder) === folder ? folder : workspace(dirname(folder)));

/** A new clinic as the Super Admin console makes it. Returns the token of the owner's invitation link. */
export async function addTestClinic(connectionString, { run, name = `Test ${run}`, categories = ['dental'] }) {
  assertLocal(connectionString);
  const db = new pg.Client({ connectionString });
  await db.connect();
  try {
    const token = randomBytes(32).toString('base64url'), admin = randomUUID();
    await db.query(`INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ($1, $2, 'Test Root', 'super_admin', 'active')`, [admin, `clinic-${run}${TEST_TEAM}`]);
    await db.query(`SELECT set_config('app.platform_admin_id', $1, false)`, [admin]);
    await db.query('SELECT plat.tenant_create($1, $2)', [{
      name, slug: `${TEST_SLUG}${run}`, categories, planCode: 'clinic', currency: 'USD', theme: 'teal', trialDays: 14,
      branchName: 'Main', timezone: 'UTC', ownerName: 'Olive Owner', ownerEmail: `owner-${run}@example.test`,
    }, createHash('sha256').update(token).digest()]);
    return token;
  } finally {
    await db.end();
  }
}

/** The clinic of addTestClinic, set up: Dr Dana works around the clock. Returns the receptionist's invitation token. */
export async function openTestClinic(connectionString, run) {
  assertLocal(connectionString);
  const db = new pg.Client({ connectionString });
  await db.connect();
  const call = async (fn, ...args) => Object.values((await db.query(`SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args)).rows[0])[0];
  try {
    const { rows: [{ tenant, owner }] } = await db.query('SELECT t.id AS tenant, u.id AS owner FROM core.tenants t JOIN core.users u ON u.tenant_id = t.id WHERE t.slug = $1', [`${TEST_SLUG}${run}`]);
    await db.query(`SELECT set_config('app.tenant_id', $1, false), set_config('app.user_id', $2, false)`, [tenant, owner]);
    const [{ id: branch }] = await call('app.branch_list'), token = randomBytes(32).toString('base64url'), hash = (t) => createHash('sha256').update(t).digest();
    const person = async (fullName, role, link) => (await call('app.staff_save', null, null, { fullName, email: `${role}-${run}@example.test`, roles: [role], branchIds: [branch] }, hash(link))).id;
    await person('Rosa Reception', 'receptionist', token);
    const { id: chair } = await call('app.room_save', null, null, branch, { name: 'Chair 1', kind: 'dental_chair' });
    const p = await call('app.practitioner_save', await person('Dana Dentist', 'doctor', randomUUID()), null, { title: 'Dr', registrationNo: null, portalVisible: true, active: true, specialties: ['general_dentistry'], services: null });
    await call('app.schedule_set', p.id, p.version, branch, JSON.stringify([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, from: '00:00', to: '23:55', roomId: chair }))));
    await call('app.settings_update', (await call('app.setup_get')).version, 'setup', { done: true });
    return token;
  } finally {
    await db.end();
  }
}
/** The reminder that would come a day before, now. */
export async function remindNow(connectionString, run) {
  assertLocal(connectionString);
  const db = new pg.Client({ connectionString });
  await db.connect();
  try {
    await db.query(`INSERT INTO core.notifications (tenant_id, branch_id, kind, appointment_id, starts_at, hours_before)
      SELECT a.tenant_id, a.branch_id, 'reminder', a.id, a.starts_at, 24 FROM sched.appointments a JOIN core.tenants t ON t.id = a.tenant_id WHERE t.slug = $1 AND a.status = 'booked'`, [`${TEST_SLUG}${run}`]);
  } finally {
    await db.end();
  }
}

export async function removeTestData(connectionString) {
  assertLocal(connectionString);
  const db = new pg.Client({ connectionString });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query('UPDATE core.tenants SET logo_file_id = NULL WHERE starts_with(slug, $1)', [TEST_SLUG]);
    await db.query('ALTER TABLE sched.appointment_events DISABLE TRIGGER appointment_events_append_only; ALTER TABLE core.access_log DISABLE TRIGGER access_log_append_only; ALTER TABLE core.audit_log DISABLE TRIGGER audit_log_append_only; ALTER TABLE core.platform_audit DISABLE TRIGGER platform_audit_append_only');
    const ids = async (sql, like) => (await db.query(sql, [like])).rows.map((r) => r.id);
    const tenants = await ids('SELECT id FROM core.tenants WHERE starts_with(slug, $1)', TEST_SLUG);
    const admins = await ids(`SELECT id FROM core.platform_admins WHERE email LIKE '%' || $1`, TEST_TEAM);
    await db.query('DELETE FROM core.platform_audit WHERE about_tenant = ANY ($1) OR admin_id = ANY ($2) OR entity_id = ANY ($2)', [tenants, admins]);
    await db.query('DELETE FROM auth.accounts WHERE admin_id = ANY ($2) OR user_id IN (SELECT id FROM core.users WHERE tenant_id = ANY ($1))', [tenants, admins]);
    await db.query('DELETE FROM core.platform_admins WHERE id = ANY ($1)', [admins]);
    for (const table of [
      'core.notifications', 'sched.recalls', 'sched.queue_tickets', 'sched.appointment_events', 'sched.appointments', 'sched.appointment_series',
      'core.access_log', 'patient.merges', 'patient.restricted_to', 'patient.consents', 'patient.documents', 'patient.health_items', 'patient.contacts', 'patient.identifiers',
      'patient.patients', 'core.media_files',
      'clinic.schedule_exceptions', 'clinic.schedules', 'clinic.practitioner_services', 'clinic.practitioner_specialties', 'clinic.practitioners',
      'clinic.services', 'clinic.service_categories', 'clinic.rooms', 'bill.tax_rates', 'bill.payment_methods',
      'core.number_sequences', 'core.branch_hours', 'core.branch_holidays', 'core.outbox', 'core.audit_log', 'core.user_roles', 'core.user_branches',
      'core.users', 'core.branches', 'core.tenant_features', 'core.tenant_categories',
    ]) {
      await db.query(`DELETE FROM ${table} WHERE tenant_id = ANY ($1)`, [tenants]);
    }
    await db.query('DELETE FROM core.tenants WHERE id = ANY ($1)', [tenants]);
    await db.query('ALTER TABLE sched.appointment_events ENABLE TRIGGER appointment_events_append_only; ALTER TABLE core.access_log ENABLE TRIGGER access_log_append_only; ALTER TABLE core.audit_log ENABLE TRIGGER audit_log_append_only; ALTER TABLE core.platform_audit ENABLE TRIGGER platform_audit_append_only');
    await db.query('COMMIT');
    // The files of these clinics. Their ids come from the database, so nothing else can be meant.
    const files = resolve(workspace(), process.env.FILES_DIR ?? 'var/files');
    await Promise.all(tenants.map((id) => rm(join(files, id), { recursive: true, force: true })));
  } finally {
    await db.end(); // closing without COMMIT rolls back
  }
}
