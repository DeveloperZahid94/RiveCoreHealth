import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { pino } from 'pino';
import sharp from 'sharp';
import yauzl from 'yauzl';
import { type Backup, SITE_TEXTS } from '@rivecore/contracts';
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
const filesDir = resolve(root, process.env['FILES_DIR'] ?? 'var/files'), keptDir = resolve(root, process.env['BACKUPS_DIR'] ?? 'var/backups/clinics');
let t: Awaited<ReturnType<typeof startApp>>, worker: Worker, owner: string, root1: string, helper: string, tenant: string, patientId: string;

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
  t = await startApp(db, { FILES_DIR: filesDir, PLATFORM_TWO_STEP: 'off' });
  worker = new Worker({ db, mailer: { send: async () => true, retry: async () => undefined }, messages: t.messages, files: new DiskFileStore(filesDir), backupsDir: keptDir, live: t.live, appUrl: 'https://app.test', logger: pino({ level: 'silent' }) });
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
  for (const name of existsSync(keptDir) ? await readdir(keptDir) : []) if (name.startsWith(`test-${run}-`)) await rm(join(keptDir, name));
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
  expect((await ok(owner, 'GET', 'staff/settings')).site).toEqual({ template: 'dental_midnight', look: null, team: true, texts: { closing: 'See you soon' }, sections: [], blocks: [], pictures: {}, work: [] });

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
  const words = Object.fromEntries(['headline', 'intro', 'treatmentsTitle', 'techTitle', 'techText', 'smileTitle', 'smileText', 'promise1Title', 'promise1Text', 'promise2Title', 'promise2Text', 'promise3Title', 'promise3Text', 'workTitle', 'workText', 'aboutTitle', 'aboutText', 'teamTitle', 'contactTitle', 'contactText', 'closing', 'closingText'].map((k) => [k, null]));
  const site = { template: null, look: null, team: true, texts: words, sections: [{ id: 'team', on: false }, { id: 'own-desk1', on: true }], blocks: [{ id: 'own-desk1', kind: 'story', title: 'Our desk', text: 'Come in.', pictures: [shown], items: [] }], pictures: { hero: shown } };
  const write = async (change: object) => call(owner, 'PUT', 'staff/settings/site', { version: (await ok(owner, 'GET', 'staff/settings')).version, ...site, ...change });
  expect((await write({ pictures: { hero: patientId } })).status).toBeGreaterThanOrEqual(400); // no picture of this clinic
  expect((await write({ blocks: [{ ...site.blocks[0], id: 'own' }] })).status).toBe(400);
  expect((await write({})).status).toBeLessThan(300);
  const seen = await ok(root1, 'GET', `platform/clinics/${tenant}/website`);
  expect(seen.site).toMatchObject({ sections: site.sections, blocks: site.blocks, pictures: { hero: shown } });
  expect(seen.pictures.find((p: { id: string }) => p.id === shown)).toEqual({ id: shown, alt: 'Our front desk', video: false, poster: null, used: true });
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

it('shows the work of a clinic: a video in parts, with its still picture', async () => {
  const film = await readFile(resolve(import.meta.dirname, '../../web-e2e/src/clip.mp4')), base = '/api/v1/staff/site';
  const send = async (path: string, body: Buffer, as = owner) => { const r = await t.request('POST', path, as, body); return { status: r.status, body: await r.json() }; };
  expect((await send(`${base}-videos`, Buffer.from('not a film, only some words'))).body.error.code).toBe('file_type');
  expect((await send(`${base}-videos`, film, root1)).status).toBe(401);
  const { status, body: { id } } = await send(`${base}-videos`, film);
  expect(status).toBe(201);
  const still = await sharp({ create: { width: 320, height: 180, channels: 3, background: 'teal' } }).png().toBuffer(), poster = (await send(`${base}-pictures/${id}/poster`, still)).body.id;
  expect((await ok(owner, 'GET', 'staff/site-pictures')).find((p: { id: string }) => p.id === id)).toEqual({ id, alt: '', video: true, poster, used: false });
  const { version, site } = await ok(owner, 'GET', 'staff/settings'), words = Object.fromEntries(Object.keys(SITE_TEXTS).map((k) => [k, site.texts[k] ?? null]));
  const { slug } = await ok(root1, 'GET', `platform/clinics/${tenant}`), open = `/api/v1/public/clinics/${slug}`;
  await ok(owner, 'PUT', 'staff/settings/site', { ...site, version, texts: words, work: [id] });
  expect((await (await t.request('GET', open)).json()).site.work).toEqual([{ id, video: true, poster }]);
  const part = await t.request('GET', `${open}/pictures/${id}`, undefined, undefined, { range: 'bytes=0-99' });
  expect([part.status, part.headers.get('content-type'), part.headers.get('content-range'), (await part.arrayBuffer()).byteLength]).toEqual([206, 'video/mp4', `bytes 0-99/${film.length}`, 100]);
  expect((await t.request('GET', `${open}/pictures/${id}`, undefined, undefined, { range: `bytes=${film.length}-` })).status).toBe(416);
  expect((await (await t.request('GET', `${open}/pictures/${id}`)).arrayBuffer()).byteLength).toBe(film.length);
  expect((await t.request('GET', `${open}/pictures/${poster}`)).headers.get('content-type')).toBe('image/webp');
  expect((await send(`/api/v1/platform/clinics/${tenant}/site-videos`, film, root1)).status).toBe(201);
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

it('lets a Super Admin give a password, and look at the clinic as one person', async () => {
  const people = await ok(helper, 'GET', `platform/clinics/${tenant}/people`), me = people.find((p: { email: string }) => p.email.startsWith('owner-'));
  const reason = 'The report looks wrong', look = `platform/clinics/${tenant}/people/${me.id}/view`;
  expect(await refused(helper, 'POST', look, { password: PASSWORD, reason, minutes: 30 })).toEqual([403, 'permission_denied']);
  expect(await refused(root1, 'POST', look, { password: 'wrong', reason, minutes: 30 })).toEqual([400, 'wrong_password']);
  const { code } = await ok(root1, 'POST', look, { password: PASSWORD, reason, minutes: 30 });
  const guest = (await ok(undefined, 'POST', 'auth/staff/support', { code })).session.accessToken;
  expect((await ok(guest, 'GET', 'staff/clinic')).user.roles).toEqual(['owner']);
  expect((await ok(guest, 'GET', `staff/patients/${patientId}`)).id).toBe(patientId);
  expect(await refused(guest, 'POST', 'staff/branches', { name: 'Mine', timezone: 'UTC' })).toEqual([403, 'support_read_only']);
  expect((await ok(owner, 'GET', 'staff/clinic')).name).toBeTruthy(); // the owner goes on working
  const [grant] = await ok(owner, 'GET', 'staff/support');
  expect(grant).toMatchObject({ scope: 'person', viewAs: me.fullName, reason });
  await ok(owner, 'POST', `staff/support/${grant.id}/answer`, { answer: 'end' });
  expect(await refused(guest, 'GET', 'staff/clinic')).toEqual([401, 'session_ended']);
});

it('takes a request of the clinic to our team and back, and keeps our notes to ourselves', async () => {
  const key = randomUUID(), ask = () => call(owner, 'POST', 'staff/tickets', { subject: 'Labels print twice', category: 'problem', urgent: true, body: 'Since this morning.' }, { 'idempotency-key': key });
  const [first, again] = [await ask(), await ask()], { id } = first.body;
  expect([first.status, again.body.id]).toEqual([201, id]);
  const list = await ok(helper, 'GET', `platform/tickets?status=open&clinic=${tenant}`);
  expect(list).toMatchObject({ total: 1, rows: [{ id, urgent: true, status: 'open', assignee: null }] });
  await ok(helper, 'POST', `platform/tickets/${id}/messages`, { body: 'It is the old driver', note: true, status: 'working' });
  await ok(helper, 'POST', `platform/tickets/${id}/messages`, { body: 'Please choose one copy.', note: false, status: 'waiting' });
  const seen = await ok(helper, 'GET', `platform/tickets/${id}`), mate = seen.team.find((p: { name: string }) => p.name === 'root Test');
  expect(seen.messages.map((m: { note: boolean }) => m.note)).toEqual([false, true, false]);
  const change = { version: seen.version, status: 'working', urgent: false, assignedTo: mate.id };
  await ok(helper, 'PUT', `platform/tickets/${id}`, change);
  expect(await refused(helper, 'PUT', `platform/tickets/${id}`, change)).toEqual([409, 'version_conflict']);
  const mine = await ok(owner, 'GET', `staff/tickets/${id}`);
  expect(JSON.stringify(mine)).not.toContain('old driver');
  expect(mine).toMatchObject({ status: 'working', messages: [{ ours: false }, { ours: true, body: 'Please choose one copy.' }] });
  await ok(owner, 'POST', `staff/tickets/${id}/messages`, { body: '', solved: true });
  expect((await ok(owner, 'GET', 'staff/tickets')).total).toBe(0);
  expect((await ok(owner, 'GET', 'staff/tickets?all=true')).rows).toHaveLength(1);
});

it('answers questions to the database, without patients or secrets', async () => {
  const known = await ok(root1, 'GET', 'platform/database/tables'), patients = (name: string) => known.tables.find((x: { name: string }) => x.name === name).patients;
  expect([patients('patients'), patients('tenants')]).toEqual([true, false]);
  const ask = (as: string, sql: string, clinicId: string | null = tenant) => call(as, 'POST', 'platform/database/run', { sql, clinicId });
  expect((await ask(root1, 'select slug from tenants')).body).toEqual({ kind: 'read', result: { columns: ['slug'], rows: [[`test-${run}`]], more: false } });
  expect((await ask(root1, 'select * from patients')).body.result.rows).toEqual([]);
  expect((await ask(helper, 'select 1')).body.error.code).toBe('permission_denied');
  for (const sql of ['drop table tenants', 'delete from rooms', 'select * from auth.accounts', "select set_config('app.sql_scope', '', true)", 'select 1; select 2']) expect((await ask(root1, sql)).status, sql).toBe(422);
  const sql = "update branches set address = 'Changed by hand' where true", trial = await ask(root1, sql);
  expect(trial.body).toMatchObject({ kind: 'write', trial: { rows: 1 } });
  expect((await ok(owner, 'GET', 'staff/branches'))[0].address).not.toBe('Changed by hand');
  const change = (rows: number, password = PASSWORD) => call(root1, 'POST', 'platform/database/change', { sql, clinicId: tenant, rows, password });
  expect((await change(1, 'wrong')).status).toBe(400);
  expect((await change(2)).body.error.code).toBe('rows_changed');
  expect((await change(1)).body.rows).toBe(1);
  expect((await ok(owner, 'GET', 'staff/branches'))[0].address).toBe('Changed by hand');
  expect((await ok(root1, 'GET', 'platform/database/health')).connections.max).toBeGreaterThan(0);
});

it('backs a clinic up, deletes it only after that, and brings it back whole', async () => {
  const count = async () => (await sql.query('SELECT auth.clinic_rows($1) AS r', [tenant])).rows[0].r as Record<string, number>;
  const list = () => ok(root1, 'GET', `platform/clinics/${tenant}/backups`) as Promise<Backup[]>;
  const make = async (kind: string) => { const { id } = await ok(root1, 'POST', `platform/clinics/${tenant}/backups`, { kind }); await until(async () => (await list()).find((x) => x.id === id)?.status === 'ready'); return id as string; };
  expect(await refused(helper, 'POST', `platform/clinics/${tenant}/backups`, { kind: 'backup' })).toEqual([403, 'permission_denied']);

  // For people: a sheet for every table that holds something.
  const excel = await make('excel'), book = await unzip(await fetchFile(root1, `platform/clinics/${tenant}/backups/${excel}/download`));
  const sheets = [...String(book.get('xl/workbook.xml')).matchAll(/sheet name="([^"]+)" sheetId="(\d+)"/g)].map((m) => [m[1], m[2]]);
  expect(sheets.map(([n]) => n)).toEqual(expect.arrayContaining(['Contents', 'Patients', 'Documents']));
  expect(String(book.get(`xl/worksheets/sheet${Object.fromEntries(sheets)['Patients']}.xml`))).toContain('Omar Hassan');
  expect([...book.values()].join('')).not.toContain('argon2');

  // Back to an earlier day, over the clinic that is there.
  const day = await make('backup'), before = await count();
  await ok(owner, 'POST', 'staff/patients', { branchId: (await ok(owner, 'GET', 'staff/branches'))[0].id, fullName: 'Added Later', sex: 'male', birthDate: '1990-01-01', birthEstimated: false, phone: '+1 555 010 4041', email: '', address: '' });
  let found = await ok(root1, 'POST', `platform/clinics/${tenant}/backups/${day}/restore`);
  expect(found).toMatchObject({ clinicId: tenant, slug: `test-${run}`, status: 'trial' });
  const slug = `test-${run}`, sure = { slug, password: PASSWORD };
  expect(await refused(root1, 'POST', `platform/restores/${found.id}`, sure)).toEqual([422, 'not_closed']);
  await ok(root1, 'POST', `platform/clinics/${tenant}/status`, { status: 'closed', reason: 'To restore it' });
  expect(await refused(root1, 'POST', `platform/restores/${found.id}`, { ...sure, slug: 'other' })).toEqual([422, 'slug_mismatch']);
  await ok(root1, 'POST', `platform/restores/${found.id}`, sure);
  expect(await count()).toEqual(before);
  expect(await list()).toHaveLength(2);
  await ok(root1, 'POST', `platform/clinics/${tenant}/status`, { status: 'active', reason: 'It is back' });
  owner = (await ok(undefined, 'POST', 'auth/staff/sign-in', { email: `owner-${run}@example.test`, password: PASSWORD })).session.accessToken; // passwords stay

  // Deleted: closed at once, gone when its backup lies in the backup folder.
  expect(await refused(root1, 'POST', `platform/clinics/${tenant}/delete`, { ...sure, slug: 'other', reason: 'They left' })).toEqual([422, 'slug_mismatch']);
  await ok(root1, 'POST', `platform/clinics/${tenant}/delete`, { ...sure, reason: 'They left' });
  expect(await refused(owner, 'GET', 'staff/clinic')).toEqual([401, 'session_ended']);
  const last = await count();
  await until(async () => (await call(root1, 'GET', `platform/clinics/${tenant}`)).status === 404);
  const [kept] = (await readdir(keptDir)).filter((n) => n.startsWith(`test-${run}-`)), gone = (await ok(root1, 'GET', 'platform/operations')).deletions.find((d: { id: string }) => d.id === tenant);
  expect(kept).toMatch(new RegExp(`^test-${run}-.*\\.zip$`));
  await worker.housekeeping();
  expect(await readdir(join(filesDir, tenant))).toEqual([gone.backup]); // here too, for thirty days
  expect(await fetchFile(root1, `platform/clinics/${tenant}/backups/${gone.backup}/download`)).toEqual(await readFile(join(keptDir, kept)));

  // Uploaded from somebody's computer: nonsense is refused, the backup is recognised.
  const upload = async (as: string, bytes: Buffer) => call(as, 'POST', 'platform/restores', bytes);
  expect((await upload(helper, Buffer.from('x'))).status).toBe(403);
  expect((await upload(root1, Buffer.from('not a zip'))).body.error.code).toBe('not_a_backup');
  found = (await upload(root1, await readFile(join(keptDir, kept)))).body;
  expect(found).toMatchObject({ clinicId: tenant, status: null });
  await ok(root1, 'POST', `platform/restores/${found.id}`, sure);
  expect(await count()).toEqual(last);
  expect((await readdir(join(filesDir, tenant))).length).toBeGreaterThanOrEqual(4); // the document and the pictures of the website are back
  await expect(restoreClinic({ file: join(keptDir, kept), connectionString: owning, filesDir })).rejects.toThrow('still there');
  await ok(root1, 'POST', `platform/clinics/${tenant}/status`, { status: 'active', reason: 'They came back' });
  expect(await refused(undefined, 'POST', 'auth/staff/sign-in', { email: `owner-${run}@example.test`, password: PASSWORD })).toEqual([401, 'invalid_credentials']); // a new password first
}, 90_000);

it('sets up a full demo clinic and removes it', async () => {
  const { id } = await ok(root1, 'POST', 'platform/clinics', {
    name: 'Demo', slug: `test-demo-${run}`, categories: ['dental'], planCode: 'multi_branch', trialDays: 0, currency: 'USD', theme: 'teal', branchName: 'Main', timezone: 'Asia/Kolkata', ownerName: 'Sam', ownerEmail: `demo-${run}@example.test`, demo: true,
  });
  const clinic = await ok(root1, 'GET', `platform/clinics/${id}`);
  expect(clinic).toMatchObject({ isDemo: true, status: 'active', usage: { patients: 16 } });
  await ok(root1, 'POST', `platform/clinics/${id}/delete-demo`);
  expect(await refused(root1, 'GET', `platform/clinics/${id}`)).toEqual([404, 'not_found']);
}, 30_000);
