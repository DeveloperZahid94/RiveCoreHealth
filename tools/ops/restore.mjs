#!/usr/bin/env node
/**
 * Brings a backup back (docs 11.4).
 *   node tools/ops/restore.mjs --from /backups/rivecore-2027-01-31T020000Z --drill
 *       Into a new database beside the real one, checked and removed again. Every quarter, and before launch.
 *   node tools/ops/restore.mjs --from … --into rivecore --files /files
 *       For real: the database must be new and empty, and so must the folder.
 * The roles must exist (db/bootstrap/00_roles.sql). Needs pg_restore, tar, BACKUP_DATABASE_URL and BACKUP_KEY.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { closed, contents, genuine, setting, unseal } from './vault.mjs';

const { from, into, drill, files } = parseArgs({ options: { from: { type: 'string' }, into: { type: 'string' }, files: { type: 'string' }, drill: { type: 'boolean' } } }).values;
if (!from || drill === Boolean(into) || (into && !files)) {
  console.error('Usage: restore.mjs --from <folder of one backup> (--drill | --into <empty database> --files <empty folder>)');
  process.exit(1);
}
const url = new URL(setting('BACKUP_DATABASE_URL')), started = Date.now();
const name = into ?? `rivecore_drill_${started}`, target = Object.assign(new URL(url), { pathname: `/${name}` });
if (!/^[a-z][a-z0-9_]{0,62}$/.test(name)) throw new Error('The name of a database is small letters, digits and _');
const connect = async (to) => { const c = new pg.Client({ connectionString: String(to) }); await c.connect(); return c; };
const open = async (part, command, args, env = {}) => {
  const child = spawn(command, args, { stdio: ['pipe', 'inherit', 'inherit'], env: { ...process.env, ...env } }), done = closed(child, command);
  const [sent, ended] = await Promise.allSettled([pipeline(createReadStream(join(from, part.file)), unseal(), child.stdin), done]);
  // A program may stop reading at the end mark it knows. That is fine if it is content; a wrong key or damage never is.
  if (sent.status === 'rejected' && !['EPIPE', 'EOF', 'ERR_STREAM_PREMATURE_CLOSE'].includes(sent.reason.code)) throw sent.reason;
  if (ended.status === 'rejected') throw ended.reason;
};

const manifest = JSON.parse(await readFile(join(from, 'manifest.json'), 'utf8'));
if (manifest.format !== 1) throw new Error('This backup has a format this version does not know');
if (!genuine(manifest)) { console.error('RESTORE FAILED: Wrong key, or the list of this backup was changed'); process.exit(1); }
const admin = await connect(url);
let folder = files, made = false;
try {
  for (const p of manifest.parts) {
    const hash = createHash('sha256');
    for await (const c of createReadStream(join(from, p.file))) hash.update(c);
    if (hash.digest('hex') !== p.sha256) throw new Error(`${p.file} is damaged: the checksum differs`);
  }
  if (drill) {
    await admin.query(`CREATE DATABASE ${name} OWNER rivecore_owner`);
    made = true;
    folder = await mkdtemp(join(tmpdir(), 'rivecore-drill-'));
  } else {
    await mkdir(folder, { recursive: true });
    if ((await readdir(folder)).length) throw new Error(`${folder} is not empty`);
  }
  let db = await connect(target);
  const { rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM pg_namespace WHERE nspname IN ('core', 'app', 'auth')`);
  await db.end();
  if (n) throw new Error(`The database ${name} is not empty`);
  const [database, uploads, inside] = manifest.parts;
  let text = '';
  await pipeline(createReadStream(join(from, inside.file)), unseal(), async (chunks) => { for await (const c of chunks) text += c; });
  const expected = JSON.parse(text);
  await open(database, 'pg_restore', ['--exit-on-error', '--single-transaction', '-h', target.hostname, '-p', target.port || '5432', '-U', decodeURIComponent(target.username), '-d', name], { PGPASSWORD: decodeURIComponent(target.password) });
  await open(uploads, 'tar', ['-C', folder, '-xf', '-']);

  // ---- Is everything there?
  db = await connect(target);
  const wrong = [], now = await contents(db);
  for (const t of Object.keys({ ...expected.tables, ...now.tables })) if (expected.tables[t] !== now.tables[t]) wrong.push(`${t}: ${now.tables[t]} rows, expected ${expected.tables[t]}`);
  for (const [k, v] of Object.entries(expected.sums)) if (now.sums[k] !== v) wrong.push(`${k}: ${now.sums[k]}, expected ${v}`);
  const media = (await db.query(`SELECT tenant_id, id, encode(sha256, 'hex') AS sha FROM core.media_files`)).rows;
  let lost = 0;
  for (const m of media) {
    const bytes = await readFile(join(folder, m.tenant_id, m.id)).catch(() => null);
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== m.sha) lost++;
  }
  // Files that were deleted while the backup ran are told, but do not make it a bad one.
  if (lost && !uploads.changed) wrong.push(`${lost} of ${media.length} uploaded files are missing or changed`);
  // The API role still can only call functions.
  const { rows: [{ open: tables }] } = await db.query(`SELECT count(*)::int AS open FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace WHERE c.relkind = 'r' AND s.nspname NOT LIKE 'pg\\_%' AND s.nspname <> 'information_schema' AND has_table_privilege('rivecore_app', c.oid, 'SELECT')`);
  if (tables) wrong.push(`the API role can read ${tables} tables`);
  await db.end();
  if (wrong.length) throw new Error(`Not everything came back:\n  ${wrong.join('\n  ')}`);
  console.log(JSON.stringify({ restored: name, takenAt: manifest.takenAt, seconds: Math.round((Date.now() - started) / 1000), tables: Object.keys(now.tables).length, clinics: now.tables['core.tenants'], files: media.length, filesMissing: lost, removed: Boolean(drill) }));
} catch (e) {
  console.error(`RESTORE FAILED: ${e.message}`);
  process.exitCode = 1;
} finally {
  if (made) {
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await rm(folder, { recursive: true, force: true });
  }
  await admin.end();
}
