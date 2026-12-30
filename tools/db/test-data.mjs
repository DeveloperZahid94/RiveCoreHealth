/**
 * Test clinics for the API and browser tests, and their removal.
 * Removes what the API and browser tests leave behind: clinics whose web address starts with
 * "test-" and platform admins at @team.rivecore.test. Nothing else is touched. Only ever on a
 * local database: it switches the append-only rule of the audit logs off inside its transaction.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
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
export async function addTestClinic(connectionString, { run, name = `Test ${run}`, categories = ['dental'], planCode = 'clinic' }) {
  assertLocal(connectionString);
  const db = new pg.Client({ connectionString });
  await db.connect();
  try {
    const token = randomBytes(32).toString('base64url'), admin = randomUUID();
    await db.query(`INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ($1, $2, 'Test Root', 'super_admin', 'active')`, [admin, `clinic-${run}${TEST_TEAM}`]);
    await db.query(`SELECT set_config('app.platform_admin_id', $1, false)`, [admin]);
    await db.query('SELECT plat.tenant_create($1, $2)', [{
      name, slug: `${TEST_SLUG}${run}`, categories, planCode, currency: 'USD', theme: 'teal', trialDays: 14,
      branchName: 'Main', timezone: 'UTC', ownerName: 'Olive Owner', ownerEmail: `owner-${run}@example.test`,
    }, createHash('sha256').update(token).digest()]);
    return token;
  } finally {
    await db.end();
  }
}

/** As the Super Admin does it: modules that no plan has. */
export async function giveModules(connectionString, run, ...features) {
  assertLocal(connectionString);
  const db = new pg.Client({ connectionString });
  await db.connect();
  try {
    await db.query('INSERT INTO core.tenant_features (tenant_id, feature_code, enabled) SELECT t.id, f, true FROM core.tenants t, unnest($2::text[]) f WHERE t.slug = $1 ON CONFLICT (tenant_id, feature_code) DO UPDATE SET enabled = true', [`${TEST_SLUG}${run}`, features]);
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
    const [{ id: branch }] = await call('app.branch_list'), token = () => randomBytes(32).toString('base64url'), links = { receptionist: token(), nurse: token(), doctor: token(), pharmacist: token() }, hash = (t) => createHash('sha256').update(t).digest();
    const person = async (fullName, role) => (await call('app.staff_save', null, null, { fullName, email: `${role}-${run}@example.test`, roles: [role], branchIds: [branch] }, hash(links[role]))).id;
    await person('Rosa Reception', 'receptionist');
    await person('Nadia Nurse', 'nurse');
    await person('Phil Pharmacist', 'pharmacist');
    const { id: chair } = await call('app.room_save', null, null, branch, { name: 'Chair 1', kind: 'dental_chair' });
    const p = await call('app.practitioner_save', await person('Dana Dentist', 'doctor'), null, { title: 'Dr', registrationNo: null, portalVisible: true, active: true, specialties: ['general_dentistry'], services: null });
    await call('app.schedule_set', p.id, p.version, branch, JSON.stringify([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, from: '00:00', to: '23:55', roomId: chair }))));
    await call('app.settings_update', (await call('app.setup_get')).version, 'setup', { done: true });
    return links;
  } finally {
    await db.end();
  }
}
/** A signed visit that nobody has made an invoice for, in a clinic of openTestClinic. The first two services get a price of 50 and 30, the first with tax. */
export async function addVisitToBill(connectionString, run, fullName) {
  assertLocal(connectionString);
  const db = new pg.Client({ connectionString });
  await db.connect();
  const call = async (fn, ...args) => Object.values((await db.query(`SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args)).rows[0])[0];
  try {
    const { rows } = await db.query('SELECT u.tenant_id AS tenant, u.id, split_part(u.email, $2, 1) AS role FROM core.tenants t JOIN core.users u ON u.tenant_id = t.id WHERE t.slug = $1', [`${TEST_SLUG}${run}`, '-']);
    const as = (role) => db.query(`SELECT set_config('app.tenant_id', $1, false), set_config('app.user_id', $2, false)`, [rows[0].tenant, rows.find((r) => r.role === role).id]);
    await as('owner');
    const [{ id: branchId }] = await call('app.branch_list'), [first, second] = await call('app.service_list');
    if (first.price !== '50.00') {
      const tax = await call('app.tax_rate_save', null, null, { name: 'VAT', rate: '10' });
      await call('app.service_save', first.id, first.version, { ...first, price: '50', taxRateId: tax.id });
      await call('app.service_save', second.id, second.version, { ...second, price: '30' });
    }
    const patient = await call('app.patient_save', null, null, { branchId, fullName, sex: 'female', birthDate: '1990-05-01', phone: '+1 555 010 2030', email: null });
    const ticket = await call('app.walk_in_create', randomUUID(), { branchId, patientId: patient.id, serviceId: first.id });
    // The account is there before the person has opened the invitation; the visit needs a doctor who works.
    await db.query(`UPDATE core.users SET status = 'active' WHERE id = $1`, [rows.find((r) => r.role === 'doctor').id]);
    await as('doctor');
    const visit = await call('app.encounter_start', { ticketId: ticket.id });
    const version = await call('app.encounter_save', visit, 1, { templateId: null, answers: { main_complaint: 'Toothache' }, diagnoses: [], procedures: [{ serviceId: second.id, quantity: 2, note: null }] });
    await call('app.encounter_sign', visit, version);
    return { patientId: patient.id, services: [first.name, second.name] };
  } finally {
    await db.end();
  }
}
/** So many patients that their list has pages. The names count up: Listed 001, Listed 002. */
export async function addPatients(connectionString, run, count) {
  assertLocal(connectionString);
  const db = new pg.Client({ connectionString });
  await db.connect();
  try {
    await db.query(`SELECT set_config('app.tenant_id', t.id::text, false), set_config('app.user_id', u.id::text, false)
      FROM core.tenants t JOIN core.users u ON u.tenant_id = t.id WHERE t.slug = $1 AND split_part(u.email, '-', 1) = 'owner'`, [`${TEST_SLUG}${run}`]);
    const branchId = (await db.query('SELECT app.branch_list() AS list')).rows[0].list[0].id;
    for (let n = 1; n <= count; n++) await db.query('SELECT app.patient_save(null, null, $1)', [{ branchId, fullName: `Listed ${String(n).padStart(3, '0')}`, sex: 'female', birthDate: '1990-05-01', phone: `+1 555 011 ${String(n).padStart(4, '0')}`, email: null }]);
  } finally {
    await db.end();
  }
}
/** Two medicines in stock and a prescription that waits, in a clinic of openTestClinic: 21 capsules of Amoxil, of which 10 expire soon. Paracet needs no prescription. */
export async function addPrescription(connectionString, run, fullName) {
  assertLocal(connectionString);
  const db = new pg.Client({ connectionString });
  await db.connect();
  const call = async (fn, ...args) => Object.values((await db.query(`SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args)).rows[0])[0];
  try {
    const { rows } = await db.query('SELECT u.tenant_id AS tenant, u.id, split_part(u.email, $2, 1) AS role FROM core.tenants t JOIN core.users u ON u.tenant_id = t.id WHERE t.slug = $1', [`${TEST_SLUG}${run}`, '-']);
    const as = (role) => db.query(`SELECT set_config('app.tenant_id', $1, false), set_config('app.user_id', $2, false)`, [rows[0].tenant, rows.find((r) => r.role === role).id]);
    const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    await as('owner');
    const [{ id: branchId }] = await call('app.branch_list'), { locations: [place] } = await call('app.inventory_options_get');
    const amoxil = await call('app.item_save', null, null, { kind: 'medicine', name: 'Amoxil', genericName: 'Amoxicillin', strength: '500 mg', form: 'capsule', medicineCode: 'amoxicillin-500-mg-capsule', prescriptionOnly: true, unit: 'capsules', packSize: 10, price: '0.50', reorderLevel: '20' });
    const paracet = await call('app.item_save', null, null, { kind: 'medicine', name: 'Paracet', genericName: 'Paracetamol', strength: '500 mg', form: 'tablet', medicineCode: 'paracetamol-500-mg-tablet', prescriptionOnly: false, unit: 'tablets', packSize: 20, price: '0.10', barcode: '4006381333931' });
    const line = (itemId, quantity, cost, number, expiresOn) => ({ itemId, quantity, cost, number, expiresOn, price: null, orderItemId: null });
    await call('app.goods_receipt_post', randomUUID(), { locationId: place.id, supplierId: null, orderId: null, lines: [line(amoxil.id, '10', '2', 'A1', inDays(20)), line(amoxil.id, '50', '10', 'A2', inDays(500)), line(paracet.id, '100', '4', 'P1', inDays(700))] });
    const patient = await call('app.patient_save', null, null, { branchId, fullName, sex: 'female', birthDate: '1990-05-01', phone: '+1 555 010 2030', email: null });
    await db.query(`UPDATE core.users SET status = 'active' WHERE id = $1`, [rows.find((r) => r.role === 'doctor').id]);
    await as('doctor');
    const visit = await call('app.encounter_start', { patientId: patient.id, branchId });
    const rx = await call('app.prescription_save', visit, null, { note: null, items: [{ itemId: amoxil.id, name: 'Amoxil', dose: '1 capsule', route: 'oral', frequency: 'three_daily', durationDays: 7, quantity: '21', instructions: 'After a meal' }] });
    await call('app.prescription_issue', rx.id, rx.version);
    return { patientId: patient.id };
  } finally {
    await db.end();
  }
}
/** The doctor writes a prescription, today, for a patient who is there already. */
export async function writePrescription(connectionString, run, fullName) {
  assertLocal(connectionString);
  const db = new pg.Client({ connectionString });
  await db.connect();
  const call = async (fn, ...args) => Object.values((await db.query(`SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args)).rows[0])[0];
  try {
    const { rows: [doctor] } = await db.query(`UPDATE core.users u SET status = 'active' FROM core.tenants t WHERE t.id = u.tenant_id AND t.slug = $1 AND u.email LIKE 'doctor-%' RETURNING u.tenant_id AS tenant, u.id`, [`${TEST_SLUG}${run}`]);
    await db.query(`SELECT set_config('app.tenant_id', $1, false), set_config('app.user_id', $2, false)`, [doctor.tenant, doctor.id]);
    const { rows: [patient] } = await db.query('SELECT id FROM patient.patients WHERE tenant_id = $1 AND full_name = $2', [doctor.tenant, fullName]);
    const visit = await call('app.encounter_start', { patientId: patient.id, branchId: (await call('app.branch_list'))[0].id });
    const rx = await call('app.prescription_save', visit, null, { note: null, items: [{ name: 'Paracetamol 500 mg', dose: '1 tablet', route: 'oral', frequency: 'three_daily', durationDays: 3, quantity: '9', instructions: 'After a meal' }] });
    await call('app.prescription_issue', rx.id, rx.version);
  } finally {
    await db.end();
  }
}
/** Opens the patient portal of a clinic of openTestClinic: two services can be booked, with no notice. */
export async function openTestPortal(connectionString, run, settings = {}) {
  assertLocal(connectionString);
  const db = new pg.Client({ connectionString });
  await db.connect();
  const call = async (fn, ...args) => Object.values((await db.query(`SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args)).rows[0])[0];
  try {
    const { rows: [{ tenant, owner }] } = await db.query('SELECT t.id AS tenant, u.id AS owner FROM core.tenants t JOIN core.users u ON u.tenant_id = t.id WHERE t.slug = $1 AND starts_with(u.email, $2)', [`${TEST_SLUG}${run}`, 'owner-']);
    await db.query(`SELECT set_config('app.tenant_id', $1, false), set_config('app.user_id', $2, false)`, [tenant, owner]);
    const services = (await call('app.service_list')).slice(0, 2);
    for (const s of services) await call('app.service_save', s.id, s.version, { ...s, durationMin: 30, bufferMin: 0, portalBookable: true, archived: false });
    await call('app.settings_update', (await call('app.settings_get')).version, 'portal', { open: true, approval: false, prices: false, noticeHours: 0, daysAhead: 60, cancelHours: 24, dailyLimit: 2, guardianAge: 18, policy: 'Please come ten minutes early.', ...settings });
    return { slug: `${TEST_SLUG}${run}`, services: services.map((s) => s.name) };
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

/** The newest visit of the clinic was two days ago. Answers which one it is. */
export async function finishVisit(connectionString, run) {
  assertLocal(connectionString);
  const db = new pg.Client({ connectionString });
  await db.connect();
  try {
    const { rows } = await db.query(`UPDATE sched.appointments SET status = 'completed', starts_at = now() - interval '2 days', ends_at = now() - interval '47 hours', busy = tstzrange(now() - interval '2 days', now() - interval '47 hours')
      WHERE id = (SELECT a.id FROM sched.appointments a JOIN core.tenants t ON t.id = a.tenant_id WHERE t.slug = $1 ORDER BY a.created_at DESC LIMIT 1) RETURNING id`, [`${TEST_SLUG}${run}`]);
    return rows[0].id;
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
    const ids = async (sql, like) => (await db.query(sql, [like])).rows.map((r) => r.id);
    const tenants = await ids('SELECT id FROM core.tenants WHERE starts_with(slug, $1)', TEST_SLUG);
    const admins = await ids(`SELECT id FROM core.platform_admins WHERE email LIKE '%' || $1`, TEST_TEAM);
    const slugs = (await db.query('SELECT slug FROM core.tenants WHERE starts_with(slug, $1) UNION SELECT slug FROM core.clinic_deletions WHERE starts_with(slug, $1)', [TEST_SLUG])).rows.map((r) => r.slug);
    // The same deletion as in the console, so every test run also tries it.
    for (const id of tenants) await db.query(`SELECT auth.delete_clinic($1, 'Test clinic', NULL)`, [id]);
    await db.query('DELETE FROM core.announcements WHERE starts_with(title, $1)', [TEST_SLUG]);
    await db.query("DELETE FROM core.site_templates WHERE starts_with(code, 'test_')");
    await db.query('DELETE FROM core.clinic_deletions WHERE starts_with(slug, $1)', [TEST_SLUG]);
    await db.query('ALTER TABLE core.platform_audit DISABLE TRIGGER platform_audit_append_only');
    await db.query('DELETE FROM core.platform_audit WHERE about_tenant = ANY ($1) OR admin_id = ANY ($2) OR entity_id = ANY ($2)', [tenants, admins]);
    await db.query('ALTER TABLE core.platform_audit ENABLE TRIGGER platform_audit_append_only');
    await db.query('DELETE FROM auth.accounts WHERE admin_id = ANY ($1)', [admins]);
    await db.query('DELETE FROM core.platform_admins WHERE id = ANY ($1)', [admins]);
    await db.query('COMMIT');
    // The files of these clinics. Their ids come from the database, so nothing else can be meant.
    const files = resolve(workspace(), process.env.FILES_DIR ?? 'var/files');
    await Promise.all(tenants.map((id) => rm(join(files, id), { recursive: true, force: true })));
    // And the backups that were made before a test deleted its clinic.
    const kept = resolve(workspace(), process.env.BACKUPS_DIR ?? 'var/backups/clinics');
    for (const name of await readdir(kept).catch(() => [])) if (slugs.some((slug) => name.startsWith(`${slug}-`))) await rm(join(kept, name));
  } finally {
    await db.end(); // closing without COMMIT rolls back
  }
}
