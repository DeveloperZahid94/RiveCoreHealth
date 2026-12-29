import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { pino } from 'pino';
import sharp from 'sharp';
import yauzl from 'yauzl';
import { addTestClinic, addVisitToBill, openTestClinic, removeTestData, TEST_TEAM } from '../../../tools/db/test-data.mjs';
import { restoreClinic } from '../../../tools/platform/restore-clinic.mjs';
import { hashToken, newToken } from './common/security/secrets';
import { Database } from './infrastructure/database/db';
import { DiskFileStore } from './infrastructure/files/file-store';
import { startApp } from './testing';
import { Worker } from './worker';

const root = resolve(import.meta.dirname, '../../..'), envFile = join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** What a clinic can take with it, who may look in, and how it ends: over HTTP, with the real worker and real archives. */
const owning = process.env['DATABASE_MIGRATION_URL'] as string;
const db = new Database(process.env['DATABASE_URL'] as string, undefined, 6), sql = new pg.Client({ connectionString: owning });
const PASSWORD = 'copper lantern drift', run = randomUUID().slice(0, 8), other = randomUUID().slice(0, 8);
// The usual folder: a development server on this database may take the job instead.
const filesDir = resolve(root, process.env['FILES_DIR'] ?? 'var/files');
let t: Awaited<ReturnType<typeof startApp>>, worker: Worker, temp: string, owner: string, root1: string, helper: string, tenant: string, patientId: string;

const call = async (as: string | undefined, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await t.request(method, `/api/v1/${path}`, as, body, headers);
  const text = await res.text();
  return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '', body: text ? JSON.parse(text) : null };
};
const ok = async (...args: Parameters<typeof call>) => {
  const r = await call(...args);
  if (r.status >= 400) throw new Error(`${args[1]} ${args[2]}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const refused = async (...args: Parameters<typeof call>) => {
  const r = await call(...args);
  return [r.status, r.body?.error?.code];
};
const enter = async (realm: 'staff' | 'platform', token: string) => (await ok(undefined, 'POST', `auth/${realm}/set-password`, { token, password: PASSWORD })).session.accessToken as string;
const admin = async (name: string, role: string) => {
  const token = newToken();
  await sql.query('SELECT auth.create_admin($1, $2, $3, $4)', [`${name}-${run}${TEST_TEAM}`, `${name} Test`, role, hashToken(token)]);
  return enter('platform', token);
};
/** Lets the worker go on until the answer is there. */
const until = async <T>(look: () => Promise<T | null | undefined | false>): Promise<T> => {
  for (let i = 0; i < 60; i++) {
    const found = await look();
    if (found) return found;
    await worker.copies();
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('It never came');
};
const fetchFile = async (as: string, path: string) => {
  const grant = await call(as, 'POST', path, { password: PASSWORD });
  expect(grant.status).toBe(200);
  const without = await t.request('GET', grant.body.url);
  expect(without.status).toBe(404); // the address alone opens nothing
  await without.arrayBuffer();
  const res = await t.request('GET', grant.body.url, undefined, undefined, { cookie: grant.cookie });
  expect(res.status).toBe(200);
  const bytes = Buffer.from(await res.arrayBuffer());
  expect(res.headers.get('content-length')).toBe(String(bytes.length));
  return bytes;
};
const unzip = async (bytes: Buffer) => {
  const zip = await promisify<Buffer, yauzl.Options, yauzl.ZipFile>(yauzl.fromBuffer)(bytes, { lazyEntries: true }), found = new Map<string, Buffer>();
  await new Promise<void>((done, fail) => {
    zip.on('error', fail).on('end', () => done()).on('entry', (e: yauzl.Entry) => zip.openReadStream(e, async (err, stream) => {
      if (err) return fail(err);
      const parts: Buffer[] = [];
      for await (const p of stream) parts.push(p as Buffer);
      found.set(e.fileName, Buffer.concat(parts));
      zip.readEntry();
    }));
    zip.readEntry();
  });
  return found;
};
const rows = (files: Map<string, Buffer>, table: string) => JSON.parse(String(files.get(`json/${table}.json`))) as Record<string, unknown>[];

beforeAll(async () => {
  await sql.connect();
  temp = await mkdtemp(join(tmpdir(), 'rc-restore-'));
  t = await startApp(db, { FILES_DIR: filesDir, PLATFORM_TWO_STEP: 'off' });
  worker = new Worker({ db, mailer: { send: async () => true, retry: async () => undefined }, messages: t.messages, files: new DiskFileStore(filesDir), live: t.live, appUrl: 'https://app.test', logger: pino({ level: 'silent' }) });
  owner = await enter('staff', await addTestClinic(owning, { run }));
  await addTestClinic(owning, { run: other });
  await openTestClinic(owning, run);
  ({ patientId } = await addVisitToBill(owning, run, 'Maria Lopez'));
  [root1, helper] = [await admin('root', 'super_admin'), await admin('helper', 'support')];
  const clinic = await ok(owner, 'GET', 'staff/clinic');
  tenant = clinic.id;
  const [{ id: branchId }] = await ok(owner, 'GET', 'staff/branches');
  await ok(owner, 'POST', 'staff/patients', { branchId, fullName: 'Omar Hassan', sex: 'male', birthDate: '1958-11-23', birthEstimated: false, phone: '+1 555 010 4040', email: '', address: '' });
  const picture = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#0f766e' } }).png().toBuffer();
  const file = await ok(owner, 'POST', 'staff/files', picture);
  await ok(owner, 'POST', `staff/patients/${patientId}/documents`, { fileId: file.id, title: 'X-ray: lower/left', category: 'insurance', dated: new Date().toISOString().slice(0, 10) });
}, 60_000);
afterAll(async () => {
  await Promise.all([t?.close(), db.close()]);
  await sql.query('DELETE FROM core.clinic_deletions WHERE clinic_id = $1', [tenant]);
  await sql.end();
  await removeTestData(owning);
  await rm(temp, { recursive: true, force: true });
});

it('gives clinics a website, and lets them choose and write their own', async () => {
  const words = { headline: null, intro: null, techTitle: null, techText: null, smileTitle: null, smileText: null, closing: null };
  const code = `test_${run.replace(/\d/g, (d) => 'ghijklmnop'[+d])}`, template = { name: 'Test look', description: '', design: 'smile', look: 'mint', category: 'dental', content: { ...words, headline: 'Made by the platform' }, position: 900, isActive: false };
  expect(await refused(owner, 'GET', 'platform/site-templates')).toEqual([401, 'unauthorized']);
  expect(await refused(helper, 'POST', 'platform/site-templates', { ...template, code })).toEqual([403, 'permission_denied']);
  await ok(root1, 'POST', 'platform/site-templates', { ...template, code });
  expect(await refused(root1, 'POST', 'platform/site-templates', { ...template, code })).toEqual([409, 'duplicate']);

  const choice = await ok(owner, 'GET', 'staff/site-templates');
  expect(choice.current).toBe('dental_signature');
  expect(choice.templates.map((x: { code: string }) => x.code)).not.toContain(code);
  const save = async (site: object) => ok(owner, 'PUT', 'staff/settings/site', { version: (await ok(owner, 'GET', 'staff/settings')).version, template: null, look: null, team: true, texts: words, ...site });
  await expect(save({ template: code })).rejects.toThrow('invalid_input');
  await expect(save({ look: 'pink' })).rejects.toThrow('400');
  await expect(save({ texts: { ...words, headline: 'x'.repeat(71) } })).rejects.toThrow('400');
  await save({ template: 'dental_midnight', texts: { ...words, closing: ' See you soon ' } });
  expect((await ok(owner, 'GET', 'staff/settings')).site).toEqual({ template: 'dental_midnight', look: null, team: true, texts: { closing: 'See you soon' }, sections: [], blocks: [], pictures: {} });

  const give = async (body: object) => call(root1, 'PUT', `platform/clinics/${tenant}/site`, { version: (await ok(root1, 'GET', `platform/clinics/${tenant}`)).version, ...body });
  expect((await give({ template: code })).status).toBe(204);
  expect(await ok(owner, 'GET', 'staff/site-templates')).toMatchObject({ current: code });
  expect((await give({ template: code, version: 1 })).body.error.code).toBe('version_conflict');
  const mine = (await ok(root1, 'GET', 'platform/site-templates')).find((x: { code: string }) => x.code === code);
  expect(mine).toMatchObject({ clinics: 1, content: { headline: 'Made by the platform' } });
  await ok(root1, 'PUT', `platform/site-templates/${code}`, { ...template, name: 'Test look two', version: mine.version });
  expect((await give({ template: null })).status).toBe(204);
});

it('puts the pictures and parts of a clinic on its website, and only those', async () => {
  const picture = (color: string) => sharp({ create: { width: 2400, height: 1200, channels: 3, background: color } }).png().toBuffer();
  const add = async (as: string, path: string, color: string) => (await (await t.request('POST', `/api/v1/${path}`, as, await picture(color))).json()).id as string;
  const [shown, spare, given] = [await add(owner, 'staff/site-pictures', 'teal'), await add(owner, 'staff/site-pictures', 'red'), await add(root1, `platform/clinics/${tenant}/site-pictures`, 'gold')];
  expect((await t.request('POST', '/api/v1/staff/site-pictures', owner, Buffer.from('%PDF-1.4 not a picture'))).status).toBe(400);
  await ok(owner, 'PUT', `staff/site-pictures/${shown}`, { alt: 'Our front desk' });

  // The clinic changes words, the platform what stands where: both work on the same website.
  const words = Object.fromEntries(['headline', 'intro', 'treatmentsTitle', 'techTitle', 'techText', 'smileTitle', 'smileText', 'promise1Title', 'promise1Text', 'promise2Title', 'promise2Text', 'promise3Title', 'promise3Text', 'teamTitle', 'contactTitle', 'contactText', 'closing', 'closingText'].map((k) => [k, null]));
  const site = { template: null, look: null, team: true, texts: words, sections: [{ id: 'team', on: false }, { id: 'own-desk1', on: true }], blocks: [{ id: 'own-desk1', kind: 'story', title: 'Our desk', text: 'Come in.', pictures: [shown], items: [] }], pictures: { hero: shown } };
  const write = async (change: object) => call(owner, 'PUT', 'staff/settings/site', { version: (await ok(owner, 'GET', 'staff/settings')).version, ...site, ...change });
  expect((await write({ pictures: { hero: patientId } })).status).toBeGreaterThanOrEqual(400); // no picture of this clinic
  expect((await write({ blocks: [{ ...site.blocks[0], id: 'own' }] })).status).toBe(400);
  expect((await write({})).status).toBeLessThan(300);
  const seen = await ok(root1, 'GET', `platform/clinics/${tenant}/website`);
  expect(seen.site).toMatchObject({ sections: site.sections, blocks: site.blocks, pictures: { hero: shown } });
  expect(seen.pictures.find((p: { id: string }) => p.id === shown)).toEqual({ id: shown, alt: 'Our front desk', used: true });
  const edit = (version: number) => call(root1, 'PUT', `platform/clinics/${tenant}/website`, { version, ...site, pictures: { hero: shown, technology: given } });
  expect((await edit(seen.version)).status).toBe(204);
  expect((await edit(seen.version)).body.error.code).toBe('version_conflict');
  expect(await refused(owner, 'GET', `platform/clinics/${tenant}/website`)).toEqual([401, 'unauthorized']);

  // Visitors get what the website shows, small enough for a phone. Nothing else.
  await sql.query(`UPDATE core.tenants SET settings = jsonb_set(settings, '{portal}', coalesce(settings -> 'portal', '{}') || '{"open": true}') WHERE id = $1`, [tenant]);
  const visit = (id: string) => t.request('GET', `/api/v1/public/clinics/test-${run}/pictures/${id}`);
  const file = await visit(shown);
  expect([file.status, file.headers.get('content-type')]).toEqual([200, 'image/webp']);
  expect((await sharp(Buffer.from(await file.arrayBuffer())).metadata()).width).toBe(1920);
  expect([(await visit(given)).status, (await visit(spare)).status]).toEqual([200, 404]);
  expect(await refused(owner, 'DELETE', `staff/site-pictures/${shown}`)).toEqual([422, 'in_use']);
  await ok(owner, 'DELETE', `staff/site-pictures/${spare}`);
  expect((await ok(owner, 'GET', 'staff/site-pictures')).map((p: { id: string }) => p.id).sort()).toEqual([shown, given].sort());
});

it('gives the owner a copy of everything, after the password, and only of this clinic', async () => {
  expect(await refused(owner, 'POST', 'staff/copies', { patientId: null, password: 'wrong password here' })).toEqual([400, 'wrong_password']);
  const { id } = await ok(owner, 'POST', 'staff/copies', { patientId: null, password: PASSWORD });
  await until(async () => (await ok(owner, 'GET', 'staff/copies')).find((c: { id: string; status: string }) => c.id === id && c.status === 'ready'));
  const files = await unzip(await fetchFile(owner, `staff/copies/${id}/download`));
  expect(rows(files, 'patient.patients').map((p) => p['full_name']).sort()).toEqual(['Maria Lopez', 'Omar Hassan']);
  const { rows: [{ n }] } = await sql.query('SELECT count(*)::int AS n FROM core.audit_log WHERE tenant_id = $1', [tenant]);
  expect(rows(files, 'core.audit_log').length).toBeLessThanOrEqual(n);
  expect(String(files.get('csv/patient.patients.csv'))).toContain("'+1 555 010 2030");
  expect([...files.keys()].some((k) => /^files\/\S+ Maria Lopez\/X-ray_ lower_left-[0-9a-f]{8}\.\w+$/.test(k))).toBe(true);
  expect(String(files.get('dictionary.csv'))).toContain('patient.patients,full_name,text,');
  const all = [...files.values()].map(String).join('');
  expect(all).not.toContain(other);
  expect(all).not.toMatch(/argon2|password_hash|refresh/);
  expect(await refused(root1, 'GET', 'staff/copies')).toEqual([401, 'unauthorized']);
});

it('gives one patient’s record without anyone else’s', async () => {
  const { id } = await ok(owner, 'POST', 'staff/copies', { patientId, password: PASSWORD });
  await until(async () => (await ok(owner, 'GET', 'staff/copies')).find((c: { id: string; status: string }) => c.id === id && c.status === 'ready'));
  const files = await unzip(await fetchFile(owner, `staff/copies/${id}/download`));
  expect(rows(files, 'patient.patients')).toHaveLength(1);
  expect(rows(files, 'emr.encounter_procedures')).toHaveLength(1);
  expect([...files.values()].map(String).join('')).not.toContain('Omar');
  expect(String(files.get('names.csv'))).toContain('Dana Dentist');
});

it('lets support look in after the owner said so, and never change anything', async () => {
  const { id } = await ok(helper, 'POST', `platform/clinics/${tenant}/support`, { reason: 'The owner cannot find the invoice', scope: 'setup', minutes: 30 });
  expect(await refused(helper, 'POST', `platform/support/${id}/open`)).toEqual([409, 'status_changed']);
  await ok(owner, 'POST', `staff/support/${id}/answer`, { answer: 'give' });
  const { code } = await ok(helper, 'POST', `platform/support/${id}/open`);
  const guest = (await ok(undefined, 'POST', 'auth/staff/support', { code })).session.accessToken;
  expect(await refused(undefined, 'POST', 'auth/staff/support', { code })).toEqual([404, 'link_expired']);
  expect((await ok(guest, 'GET', 'staff/clinic')).supportUntil).toBeTruthy();
  expect(await refused(guest, 'POST', 'staff/branches', { name: 'Mine', timezone: 'UTC' })).toEqual([403, 'support_read_only']);
  expect(await refused(guest, 'GET', `staff/patients/${patientId}`)).toEqual([403, 'permission_denied']);
  await ok(owner, 'POST', `staff/support/${id}/answer`, { answer: 'end' });
  expect(await refused(guest, 'GET', 'staff/clinic')).toEqual([401, 'session_ended']);
  const today = new Date().toISOString().slice(0, 10);
  const log = await ok(owner, 'POST', 'staff/logs/search', { log: 'changes', from: today, to: today, group: 'support' });
  expect(log.items.map((x: { action: string }) => x.action)).toEqual(['support.ended', 'support.opened', 'support.given', 'support.asked']);
});

it('deletes a clinic only with its backup in hand, and can bring it back whole', async () => {
  const count = async () => (await sql.query('SELECT auth.clinic_rows($1) AS r', [tenant])).rows[0].r as Record<string, number>;
  await ok(root1, 'POST', `platform/clinics/${tenant}/status`, { status: 'closed', reason: 'They left' });
  expect(await refused(root1, 'POST', `platform/clinics/${tenant}/backup`)).toEqual([422, 'closed_recently']);
  await sql.query(`UPDATE core.tenants SET status_changed_at = now() - interval '31 days' WHERE id = $1`, [tenant]);
  expect(await refused(helper, 'POST', `platform/clinics/${tenant}/backup`)).toEqual([403, 'permission_denied']);
  await ok(root1, 'POST', `platform/clinics/${tenant}/backup`);
  await until(async () => (await ok(root1, 'GET', `platform/clinics/${tenant}/backup`)).status === 'ready');
  const end = (sha256: string) => ({ slug: `test-${run}`, sha256, reason: 'They left', password: PASSWORD });
  const bytes = await fetchFile(root1, `platform/clinics/${tenant}/backup/download`), sha = createHash('sha256').update(bytes).digest('hex');
  expect(await refused(root1, 'POST', `platform/clinics/${tenant}/delete`, end(sha.replace(/^./, (c) => (c === '0' ? '1' : '0'))))).toEqual([422, 'backup_mismatch']);
  const before = await count();
  await ok(root1, 'POST', `platform/clinics/${tenant}/delete`, end(sha));
  expect(await refused(root1, 'GET', `platform/clinics/${tenant}`)).toEqual([404, 'not_found']);
  expect(await refused(owner, 'GET', 'staff/clinic')).toEqual([401, 'session_ended']);
  await worker.housekeeping();
  expect(await readdir(join(filesDir, tenant))).toHaveLength(1); // the backup, for thirty more days

  const file = join(temp, 'backup.zip');
  await writeFile(file, bytes);
  const back = await restoreClinic({ file, connectionString: owning, filesDir });
  expect(back).toMatchObject({ tenantId: tenant });
  expect(back.files).toBeGreaterThanOrEqual(3); // the document and the pictures of the website
  expect(await count()).toEqual(before);
  await expect(restoreClinic({ file, connectionString: owning, filesDir })).rejects.toThrow('still there');
  await ok(root1, 'POST', `platform/clinics/${tenant}/status`, { status: 'active', reason: 'They came back' });
  expect(await refused(undefined, 'POST', 'auth/staff/sign-in', { email: `owner-${run}@example.test`, password: PASSWORD })).toEqual([401, 'invalid_credentials']); // a new password first
}, 60_000);

it('sets up a full demo clinic and removes it', async () => {
  const { id } = await ok(root1, 'POST', 'platform/clinics', {
    name: 'Demo', slug: `test-demo-${run}`, categories: ['dental'], planCode: 'multi_branch', trialDays: 0, currency: 'USD', theme: 'teal', branchName: 'Main', timezone: 'Asia/Kolkata', ownerName: 'Sam', ownerEmail: `demo-${run}@example.test`, demo: true,
  });
  const clinic = await ok(root1, 'GET', `platform/clinics/${id}`);
  expect(clinic).toMatchObject({ isDemo: true, status: 'active', usage: { patients: 16 } });
  await ok(root1, 'POST', `platform/clinics/${id}/delete-demo`);
  expect(await refused(root1, 'GET', `platform/clinics/${id}`)).toEqual([404, 'not_found']);
}, 30_000);
