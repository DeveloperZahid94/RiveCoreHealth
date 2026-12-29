#!/usr/bin/env node
/**
 * npm run demo: a demo clinic with branches, staff, hours, prices, invented patients and appointments, and a demo Super Admin.
 * The sign-in page offers these accounts in development. Run it again to repair their sign-in;
 * clinic data that is already there is left alone. Local databases only: the password is public.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import argon2 from 'argon2';
import pg from 'pg';
import sharp from 'sharp';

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

/** A few finished visits with prescriptions, vitals over time, and the clinic's own medicines. Added once. */
async function addVisits() {
  const tenant = await one(`SELECT id FROM core.tenants WHERE slug = 'demo'`);
  if (await one('SELECT id FROM emr.encounters WHERE tenant_id = $1 LIMIT 1', [tenant])) return 0;
  await as('app.tenant_id', tenant);
  const user = (email) => one('SELECT id FROM core.users WHERE tenant_id = $1 AND email = $2', [tenant, email]);
  const doctor = await user('doctor@demo.test');
  await as('app.user_id', await user('owner@demo.test'));
  for (const [name, medicineCode, genericName, strength, form] of [['Amoxil', 'amoxicillin-500-mg-capsule', 'Amoxicillin', '500 mg', 'capsule'], ['Azithromycin', 'azithromycin-500-mg-tablet', 'Azithromycin', '500 mg', 'tablet']]) {
    if (!(await one('SELECT id FROM inv.items WHERE tenant_id = $1 AND medicine_code = $2', [tenant, medicineCode]))) await call('app.item_save', null, null, { kind: 'medicine', name, medicineCode, genericName, strength, form, prescriptionOnly: true });
  }
  await as('app.user_id', doctor);
  const branchId = (await call('app.branch_list'))[0].id, services = await call('app.service_list'), templates = await call('app.template_list');
  const patient = (name) => one('SELECT id FROM patient.patients WHERE tenant_id = $1 AND full_name = $2 AND merged_into IS NULL LIMIT 1', [tenant, name]);
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), rx = { itemId: null, medicineCode: null, route: 'oral', instructions: null, overrideReason: null };
  let n = 0;
  for (const [name, time, complaint, diagnosis, icd10, weights, line] of [
    ['Omar Hassan', '09:00', 'Check of blood pressure and sugar', 'High blood pressure', null, [92, 90.5, 89, 87.5], { ...rx, name: 'Metformin 500 mg tablet', dose: '1 tablet', frequency: 'twice_daily', durationDays: 30, quantity: '60', instructions: 'With food' }],
    ['Aisha Khan', '10:00', 'Sore throat and fever for two days', 'Sore throat', null, [61.2, 61], { ...rx, name: 'Azithromycin 500 mg tablet', dose: '1 tablet', frequency: 'once_daily', durationDays: 3, quantity: '3' }],
  ]) {
    const id = await patient(name);
    if (!id) continue;
    for (const [i, kg] of weights.entries()) {
      await db.query(`INSERT INTO emr.vitals (tenant_id, branch_id, patient_id, systolic, diastolic, pulse, weight_kg, height_cm, measured_at, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, 172, now() - make_interval(days => $8), $9)`,
        [tenant, branchId, id, 148 - i * 6, 92 - i * 3, 78 - i, kg, (weights.length - i) * 60, doctor]);
    }
    const visit = await call('app.encounter_start', { patientId: id, branchId, day, time });
    const template = templates.find((t) => t.name === 'General consultation') ?? templates[0], required = template.definition.sections.flatMap((s) => s.fields).filter((f) => f.required);
    const { version } = await call('app.encounter_get', visit);
    const service = services.find((s) => s.name === 'Consultation') ?? services[0];
    const saved = await call('app.encounter_save', visit, version, { templateId: template.id, answers: Object.fromEntries(required.map((f) => [f.key, f.type === 'choice' ? f.options[0] : complaint])), diagnoses: [{ name: diagnosis, icd10 }], procedures: [{ serviceId: service.id, quantity: 1, note: null }] });
    const draft = await call('app.prescription_save', visit, null, { note: null, items: [line] });
    await call('app.prescription_issue', draft.id, draft.version);
    await call('app.encounter_sign', visit, saved);
    n++;
  }
  return n;
}

/** A pharmacy shelf with something low, something about to expire, and a prescription to hand out. */
async function addStock() {
  const tenant = await one(`SELECT id FROM core.tenants WHERE slug = 'demo'`);
  if (await one('SELECT id FROM inv.stock_documents WHERE tenant_id = $1 LIMIT 1', [tenant])) return 0;
  await as('app.tenant_id', tenant);
  await as('app.user_id', await one(`SELECT id FROM core.users WHERE tenant_id = $1 AND email = 'owner@demo.test'`, [tenant]));
  const branchId = (await call('app.branch_list')).find((b) => b.name === 'Main')?.id, place = (await call('app.inventory_options_get')).locations.find((l) => l.branchId === branchId);
  if (!place) return 0;
  const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10), known = [];
  const page = () => call('app.item_list', '', known.length);
  for (let p = await page(); p.rows.length; p = await page()) known.push(...p.rows);
  // kind, name, strength, form, medicine, on prescription, unit, pack, price, order again at, barcode, [quantity, cost, days until it expires]
  const shelf = [
    ['medicine', 'Azithromycin', '500 mg', 'tablet', 'azithromycin-500-mg-tablet', true, 'tablets', 3, '1.80', '12', '4006381333924', [[30, '27', 400]]],
    ['medicine', 'Amoxil', '500 mg', 'capsule', 'amoxicillin-500-mg-capsule', true, 'capsules', 21, '0.45', '60', '4006381333931', [[42, '8.40', 25], [210, '40', 520]]],
    ['medicine', 'Ibuprofen', '400 mg', 'tablet', 'ibuprofen-400-mg-tablet', false, 'tablets', 20, '0.20', '100', '4006381333948', [[300, '21', 610]]],
    ['medicine', 'Paracetamol', '500 mg', 'tablet', 'paracetamol-500-mg-tablet', false, 'tablets', 20, '0.10', '200', '4006381333955', [[120, '4.80', 430]]],
    ['medicine', 'Chlorhexidine', '0.2%', 'mouthwash', null, false, 'bottles', 1, '6.50', '6', '4006381333962', [[14, '42', 300]]],
    ['retail', 'Soft toothbrush', null, null, null, false, 'pieces', 1, '3.20', '10', '4006381333979', [[24, '30', null]]],
    ['consumable', 'Nitrile gloves', 'M', null, null, false, 'pairs', 50, null, '200', null, [[400, '36', 900]]],
    ['material', 'Composite A2', null, 'syringe', null, false, 'syringes', 1, null, '5', null, [[4, '72', 60]]],
  ], lines = [];
  for (const [kind, name, strength, form, medicineCode, prescriptionOnly, unit, packSize, price, reorderLevel, barcode, batches] of shelf) {
    const there = known.find((i) => i.name === name && i.strength === strength), data = { kind, name, genericName: there?.genericName ?? (medicineCode ? name : null), strength, form, medicineCode, prescriptionOnly, unit, packSize, price, reorderLevel, barcode };
    const { id } = await call('app.item_save', there?.id ?? null, there?.version ?? null, data);
    batches.forEach(([quantity, cost, days], n) => lines.push({ itemId: id, quantity: String(quantity), cost, number: kind === 'retail' ? null : `D${lines.length + 1}${n}`, expiresOn: days ? inDays(days) : null, price: null, orderItemId: null }));
  }
  const { id: supplierId } = await call('app.supplier_save', null, null, { name: 'Demo Medical Supply', contact: 'Sam Seller', phone: '+1 555 0300', email: null, address: null });
  await call('app.goods_receipt_post', randomUUID(), { locationId: place.id, supplierId, orderId: null, reference: 'DN-1001', note: null, lines });
  const composite = lines.at(-1).itemId;
  await call('app.purchase_order_save', null, null, randomUUID(), { branchId, supplierId, expectedOn: inDays(7), note: null, lines: [{ itemId: composite, quantity: '10', cost: '180' }] });
  return lines.length;
}

/** Teeth with a past, an accepted plan and a draft. Added once. */
async function addTeeth() {
  const tenant = await one(`SELECT id FROM core.tenants WHERE slug = 'demo'`);
  if (await one('SELECT id FROM emr.dental_records WHERE tenant_id = $1 LIMIT 1', [tenant])) return 0;
  await as('app.tenant_id', tenant);
  const dentist = await one(`SELECT id FROM core.users WHERE tenant_id = $1 AND email = 'dentist@demo.test'`, [tenant]);
  await as('app.user_id', dentist);
  const branchId = (await call('app.branch_list'))[0].id, services = await call('app.service_list'), service = (name) => services.find((s) => s.name === name)?.id;
  const patient = (name) => one('SELECT id FROM patient.patients WHERE tenant_id = $1 AND full_name = $2 AND merged_into IS NULL LIMIT 1', [tenant, name]);
  if (!service('Filling') || !service('Crown') || !service('Root canal treatment')) return 0;
  let n = 0;
  for (const [name, marks] of [
    ['Maria Lopez', [[900, 48, 'missing'], [900, 38, 'impacted'], [900, 36, 'filling', 'O'], [560, 24, 'filling', 'DO'], [380, 46, 'caries', 'MO'], [370, 46, 'filling', 'MO'], [190, 11, 'veneer'], [40, 26, 'caries', 'MOD'], [40, 26, 'apical_lesion'], [40, 14, 'caries', 'D'], [40, 47, 'sealant', 'O']]],
    ['John Smith', [[700, 18, 'missing'], [700, 28, 'missing'], [420, 36, 'extracted'], [300, 21, 'crown'], [300, 21, 'root_canal'], [5, 37, 'caries', 'MO'], [5, 31, 'mobile'], [5, 41, 'mobile']]],
    ['Lily Chen', [[200, 55, 'sealant', 'O'], [200, 65, 'sealant', 'O'], [20, 74, 'caries', 'O'], [20, 16, 'unerupted'], [20, 26, 'unerupted']]],
  ]) {
    const id = await patient(name);
    if (!id) continue;
    for (const [ago, tooth, code, surfaces = ''] of marks) {
      await db.query(`INSERT INTO emr.dental_records (tenant_id, branch_id, patient_id, tooth, surfaces, condition_code, status, day, created_by) VALUES ($1, $2, $3, $4, $5, $6, 'existing', current_date - $7::int, $8)`, [tenant, branchId, id, tooth, [...surfaces], code, ago, dentist]);
      n++;
    }
  }
  const item = (phase, name, price, tooth, surfaces = '') => ({ phase, serviceId: service(name), price, tooth, surfaces: [...surfaces], quantity: 1, note: null });
  const plan = (patientId, name, note, items) => call('app.treatment_plan_save', null, null, randomUUID(), { patientId, branchId, name, note, items }), maria = await patient('Maria Lopez'), john = await patient('John Smith');
  if (maria) {
    const p = await plan(maria, 'Save the upper left molar', 'The tooth can be kept. Start within a month.', [item(1, 'Root canal treatment', '320', 26), item(2, 'Crown', '450', 26), item(2, 'Filling', '80.50', 14, 'D')]);
    await call('app.treatment_plan_move', p.id, p.version, 'present', {});
    await call('app.treatment_plan_move', p.id, (await call('app.treatment_plan_get', p.id)).version, 'accept', { by: 'Maria Lopez' });
  }
  if (john) await plan(john, 'Lower left', null, [item(1, 'Filling', '80.50', 37, 'MO')]);
  return n;
}

/** The finished visits invoiced: one paid, one paid in part, and this month's expenses. Added once. */
async function addBilling() {
  const tenant = await one(`SELECT id FROM core.tenants WHERE slug = 'demo'`);
  if (await one('SELECT id FROM bill.invoices WHERE tenant_id = $1 LIMIT 1', [tenant])) return 0;
  await as('app.tenant_id', tenant);
  await as('app.user_id', await one(`SELECT id FROM core.users WHERE tenant_id = $1 AND email = 'owner@demo.test'`, [tenant]));
  const branchId = (await call('app.branch_list'))[0].id, { methods } = await call('app.billing_options_get'), { toBill: visits } = await call('app.billing_today_get', branchId);
  for (const [i, v] of visits.slice(0, 2).entries()) {
    const id = await call('app.invoice_draft_from_encounter', v.encounterId), draft = await call('app.invoice_get', id);
    if (!draft.items.length) continue;
    await call('app.invoice_issue', id, draft.version);
    const { total, patient } = await call('app.invoice_get', id), amount = i ? '15.00' : total;
    if (total === '0.00') continue;
    await call('app.payment_record', randomUUID(), { branchId, patientId: patient.id, amount, methodId: methods[i % methods.length].id, reference: null, allocations: [{ invoiceId: id, amount }] });
  }
  const day = new Date().toISOString().slice(0, 10);
  for (const [category, amount, note] of [['rent', '1200', 'Main branch'], ['utilities', '140.60', 'Electricity'], ['supplies', '38.25', 'Gloves and paper']]) await call('app.expense_record', randomUUID(), { branchId, day, category, amount, methodId: methods[0].id, note });
  return visits.length;
}

/** The patient portal, opened once; after that it is as the clinic left it. */
async function openPortal() {
  const tenant = await one(`SELECT id FROM core.tenants WHERE slug = 'demo'`);
  await as('app.tenant_id', tenant);
  await as('app.user_id', await one(`SELECT id FROM core.users WHERE tenant_id = $1 AND email = 'owner@demo.test'`, [tenant]));
  const { version, portal } = await call('app.settings_get');
  if (portal.open || portal.policy) return;
  await call('app.settings_update', version, 'portal', { ...portal, open: true, prices: true, policy: 'Please come ten minutes early and bring an identity document.' });
}

/** An invented X-ray: three of the website's drawn teeth, as light on black. */
async function xray() {
  const tooth = async (width, light) => sharp(join(root, 'apps/web/public/c/site/tooth.webp')).resize({ width }).greyscale().linear(light, -40).blur(1.6).ensureAlpha(0.8).png().toBuffer();
  const [a, b] = [await tooth(330, 0.62), await tooth(380, 0.72)];
  const bone = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><defs><linearGradient id="g" x2="0" y2="1"><stop offset=".25" stop-color="#050505"/><stop offset=".6" stop-color="#4a4a4a"/><stop offset="1" stop-color="#262626"/></linearGradient><filter id="n"><feTurbulence baseFrequency=".035" numOctaves="4"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope=".22"/></feComponentTransfer></filter></defs><rect width="1200" height="800" fill="url(#g)"/><rect y="330" width="1200" height="470" filter="url(#n)"/></svg>');
  const filling = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><path d="M560 250q40 24 92 0l10 50q-56 28-108 2Z" fill="#f6f6f6"/><text x="40" y="60" font-family="sans-serif" font-size="26" fill="#ddd">DEMO</text></svg>');
  return sharp(bone).composite([{ input: a, left: 60, top: 220, blend: 'screen' }, { input: b, left: 410, top: 170, blend: 'screen' }, { input: a, left: 800, top: 220, blend: 'screen' }, { input: filling }]).blur(0.8).jpeg({ quality: 82 }).toBuffer();
}
/** One page with a few lines of plain letters. */
function letter(lines) {
  const text = `BT /F 13 Tf 60 770 Td 22 TL ${lines.map((l) => `(${l}) '`).join(' ')} ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count 1 /Kids [3 0 R] >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let pdf = '%PDF-1.4\n';
  const starts = objects.map((o, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; }), table = pdf.length;
  return Buffer.from(`${pdf}xref\n0 6\n0000000000 65535 f \n${starts.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`, 'latin1');
}
/** What a patient finds after signing in: a finished visit of Maria Lopez with a prescription, an X-ray and a report. Added once. */
async function addPatientFiles() {
  const tenant = await one(`SELECT id FROM core.tenants WHERE slug = 'demo'`), maria = await one(`SELECT id FROM patient.patients WHERE tenant_id = $1 AND full_name = 'Maria Lopez' AND merged_into IS NULL LIMIT 1`, [tenant]);
  if (!maria || (await one('SELECT id FROM patient.documents WHERE tenant_id = $1 AND patient_id = $2 LIMIT 1', [tenant, maria]))) return 0;
  await as('app.tenant_id', tenant);
  const user = (email) => one('SELECT id FROM core.users WHERE tenant_id = $1 AND email = $2', [tenant, email]), dentist = await user('dentist@demo.test');
  await as('app.user_id', await user('owner@demo.test'));
  const branchId = (await call('app.branch_list')).find((b) => b.name === 'Main')?.id, service = (await call('app.service_list')).find((s) => s.name === 'Filling');
  const { practitioners } = await call('app.calendar_get', branchId, new Date().toISOString().slice(0, 10), 1), doctor = practitioners.find((p) => p.serviceIds.includes(service?.id) && p.name.includes('Dana')) ?? practitioners.find((p) => p.serviceIds.includes(service?.id));
  if (!doctor) return 0;
  // Booked for later and then set back, because nobody can book in the past. A day without another visit of hers.
  const later = new Date(Date.now() + 45 * 86_400_000).toISOString().slice(0, 10), day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  const visit = await call('app.appointment_book', randomUUID(), { branchId, patientId: maria, practitionerId: doctor.id, serviceId: service.id, roomId: null, day: later, time: '10:15', note: null, overbook: true });
  await db.query(`UPDATE sched.appointments SET starts_at = starts_at - make_interval(days => 48), ends_at = ends_at - make_interval(days => 48), busy = tstzrange(lower(busy) - make_interval(days => 48), upper(busy) - make_interval(days => 48)), overbooked = true, status = 'completed' WHERE id = $1`, [visit]);
  await db.query('DELETE FROM core.notifications WHERE appointment_id = $1', [visit]); // no email about a visit that is over
  await as('app.user_id', dentist);
  const encounter = await call('app.encounter_start', { patientId: maria, branchId }), line = { itemId: null, overrideReason: null, route: 'oral' };
  const draft = await call('app.prescription_save', encounter, null, { note: 'Come back if the pain does not stop after two days.', items: [
    { ...line, name: 'Ibuprofen 400 mg tablet', medicineCode: null, dose: '1 tablet', frequency: 'three_daily', durationDays: 3, quantity: '9', instructions: 'After food' },
    { ...line, name: 'Chlorhexidine 0.2% mouthwash', medicineCode: null, dose: '10 ml', route: 'mouthwash', frequency: 'twice_daily', durationDays: 7, quantity: '1', instructions: 'Not within half an hour of brushing' }] });
  await call('app.prescription_issue', draft.id, draft.version);
  await db.query(`UPDATE emr.encounters SET visit_at = ($2 || ' 10:20')::timestamp AT TIME ZONE 'UTC' WHERE id = $1`, [encounter, day]); // entered now, for the day of the visit
  const folder = join(resolve(root, process.env.FILES_DIR ?? 'var/files'), tenant), files = [
    ['imaging', 'X-ray after the filling', 'image/jpeg', await xray()],
    ['clinical', 'Report of your treatment', 'application/pdf', letter(['Demo Family & Dental Clinic', '', 'Report of your treatment', 'Patient: Maria Lopez', '', 'One filling on the upper left side. The X-ray shows that it fits well.', 'You can eat again after two hours. The next check is in six months.', '', 'Invented for the demo clinic.'])],
  ];
  mkdirSync(folder, { recursive: true });
  for (const [category, title, mime, bytes] of files) {
    const id = randomUUID();
    writeFileSync(join(folder, id), bytes, { flag: 'wx', mode: 0o600 });
    await call('app.media_register', id, mime, bytes.length, createHash('sha256').update(bytes).digest());
    await call('app.document_release', await call('app.document_add', maria, { fileId: id, category, title, dated: day, teeth: [], encounterId: encounter }), true);
  }
  return files.length + 1;
}

/** Attendance, leave and salaries of the staff: last month paid, this month running. Added once, with the modules switched on. */
async function addTeam() {
  const tenant = await one(`SELECT id FROM core.tenants WHERE slug = 'demo'`);
  if (await one('SELECT user_id FROM hr.people WHERE tenant_id = $1 LIMIT 1', [tenant])) return 0;
  await db.query(`INSERT INTO core.tenant_features (tenant_id, feature_code, enabled) SELECT $1, f, true FROM unnest(ARRAY['expenses', 'attendance', 'payroll']) f ON CONFLICT (tenant_id, feature_code) DO UPDATE SET enabled = true`, [tenant]);
  await as('app.tenant_id', tenant);
  const user = (email) => one('SELECT id FROM core.users WHERE tenant_id = $1 AND email = $2', [tenant, email]);
  await as('app.user_id', await user('owner@demo.test'));
  const branchId = (await call('app.branch_list')).find((b) => b.name === 'Main')?.id, { version, attendance } = await call('app.settings_get');
  if (!branchId) return 0;
  await call('app.settings_update', version, 'attendance', { ...attendance, weeklyOff: [6, 7] });
  const day = (n, from = Date.now()) => new Date(from + n * 86_400_000).toISOString().slice(0, 10), today = day(0), thisMonth = `${today.slice(0, 7)}-01`, lastMonth = `${day(-1, Date.parse(thisMonth)).slice(0, 7)}-01`;
  await call('app.team_place_set', branchId, { lat: 40.7128, lng: -74.006, radius: 200 }); // a public square
  await call('app.holiday_set', `${Number(today.slice(0, 4)) + 1}-01-01`, "New Year's Day", [branchId]);
  const team = [['dentist', 'monthly', '6200', null], ['doctor', 'monthly', '5800', null], ['manager', 'monthly', '3900', null], ['reception', 'monthly', '2400', '18'], ['pharmacy', 'daily', '140', null], ['cashier', 'hourly', '16.50', '22']];
  let n = 0;
  for (const [i, [name, kind, rate, overtimeRate]] of team.entries()) {
    const id = await user(`${name}@demo.test`);
    if (!id) continue;
    await call('app.team_person_save', id, null, { attendance: true, again: name !== 'cashier', branchId, startedOn: lastMonth, endedOn: null, weeklyOff: null, from: null, to: null });
    await call('app.pay_save', id, null, { kind, rate, overtimeRate, extraDays: false, additions: name === 'manager' ? [{ name: 'Phone', amount: '40' }] : [], deductions: kind === 'monthly' ? [{ name: 'Pension', amount: '120' }] : [] });
    for (let d = lastMonth, k = 0; d < today; d = day(1, Date.parse(d)), k++) {
      if ([0, 6].includes(new Date(d).getUTCDay()) || (k + i * 5) % 23 === 9) continue; // now and then somebody is absent
      const late = (k * 7 + i * 3) % 11 === 0 ? 35 : (k + i) % 6, away = (k + i) % 19 === 4;
      await db.query(`INSERT INTO hr.shifts (tenant_id, user_id, branch_id, day, in_at, out_at, in_lat, in_lng, in_accuracy, in_away_m, in_note) VALUES ($1, $2, $3, $4::date, ($4::date + time '08:55' + make_interval(mins => $5)) AT TIME ZONE 'UTC', ($4::date + time '18:02' + make_interval(mins => $6)) AT TIME ZONE 'UTC', $7, -74.006, 12, $8, 'The camera of this computer is broken')`,
        [tenant, id, branchId, d, late, (k * 5 + i) % 25, away ? 40.7328 : 40.7129, away ? 2224 : 11]);
      n++;
    }
  }
  const types = (await call('app.team_list')).types, paid = types.find((t) => t.paid), leave = (from, days, note) => ({ typeId: paid.id, firstDay: day(from), lastDay: day(from + days), halfDay: false, note });
  if (paid) {
    const monday = ((8 - new Date().getUTCDay()) % 7) + 14, reception = await user('reception@demo.test'), cashier = await user('cashier@demo.test');
    if (reception) await call('app.leave_add', reception, leave(monday, 4, 'Family holiday'));
    if (cashier) {
      await as('app.user_id', cashier);
      await call('app.leave_ask', leave(monday + 1, 1, 'Moving house'));
      await as('app.user_id', await user('owner@demo.test'));
    }
  }
  const run = await call('app.payroll_approve', branchId, lastMonth), { methods } = await call('app.payroll_get', branchId, lastMonth);
  await call('app.payroll_pay', run, (await call('app.payroll_get', branchId, lastMonth)).run.version, today, methods[0].id);
  return n;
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
    `UPDATE auth.accounts SET password_hash = $2, password_temporary_until = NULL, password_changed_at = now(), failed_count = 0, locked_until = NULL, totp_secret = NULL, totp_confirmed_at = NULL
      WHERE admin_id = $3 OR user_id IN (${users})`, [staff, hash, admin]);
  const patients = await addPatients(), appointments = await addAppointments(), visits = await addVisits(), stock = await addStock(), invoices = await addBilling(), teeth = await addTeeth();
  await openPortal();
  const files = await addPatientFiles(), days = await addTeam();
  await db.query('COMMIT');
  console.log(`${isNew ? 'Demo clinic added' : 'The demo clinic was already there; sign-in repaired'}. ${patients} patients and ${appointments} appointments and ${visits} visits and ${invoices} invoices and ${stock} batches and ${teeth} marks on teeth and ${files} files for a patient and ${days} days at work added. ${rowCount} accounts, password: ${accounts.password}`);
  console.log('Patient portal: http://localhost:4300/c/demo as maria.lopez@patients.demo.test (sign-in codes arrive at http://localhost:8027)');
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await db.end(); // without COMMIT nothing is kept
}
