#!/usr/bin/env node
/**
 * One full backup: database and uploaded files, encrypted, with what is in it (docs 11.4).
 *   node tools/ops/backup.mjs
 * Needs pg_dump, tar, BACKUP_DATABASE_URL (a role that may read everything), BACKUP_KEY, BACKUP_DIR and FILES_DIR.
 * Meant to run every 15 minutes. All sets of two days are kept, then the first of each day for BACKUP_KEEP_DAYS (30), and always the last three.
 */
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import pg from 'pg';
import { closed, contents, measured, outdated, seal, setting, signed } from './vault.mjs';

const url = setting('BACKUP_DATABASE_URL'), folder = setting('BACKUP_DIR'), files = setting('FILES_DIR'), keep = Number(process.env.BACKUP_KEEP_DAYS ?? 30);
const NAME = /^rivecore-\d{4}-\d{2}-\d{2}T\d{6}Z$/;
const started = Date.now(), name = `rivecore-${new Date(started).toISOString().replace(/:|\.\d+/g, '')}`, partial = join(folder, `${name}.partial`);

const target = (as) => createWriteStream(join(partial, as), { mode: 0o600 });
async function store(as, command, args, { env = {}, fine } = {}) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...env } }), done = closed(child, command, fine);
  const [size, code] = await Promise.all([measured(child.stdout, seal(), target(as)), done]);
  return { file: as, ...size, ...(code ? { changed: true } : {}) };
}

await mkdir(partial, { recursive: true, mode: 0o700 });
// What a run that was stopped halfway left behind.
for (const old of await readdir(folder)) if (/^rivecore-.*\.partial$/.test(old) && old < `rivecore-${new Date(started - 86_400_000).toISOString().slice(0, 10)}`) await rm(join(folder, old), { recursive: true });
const db = new pg.Client({ connectionString: url });
await db.connect();
try {
  // The counts and the dump see the same moment.
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const { rows: [{ id }] } = await db.query('SELECT pg_export_snapshot() AS id');
  const inside = await contents(db);
  const { username, password, hostname, port, pathname } = new URL(url);
  // The password goes by the environment: arguments can be read by every user of the server.
  const parts = [await store('database.dump.enc', 'pg_dump', ['--format=custom', `--snapshot=${id}`, '-h', hostname, '-p', port || '5432', '-U', decodeURIComponent(username), '-d', pathname.slice(1)], { env: { PGPASSWORD: decodeURIComponent(password) } })];
  await db.query('COMMIT');
  // After the database, so every file it knows is there.
  // Its 1 means that a file changed or went while it ran, as they do in a clinic at work: noted, and no reason to have no backup.
  parts.push(await store('files.tar.enc', 'tar', ['-C', files, '-cf', '-', '.'], { fine: [0, 1] }));
  parts.push({ file: 'contents.json.enc', ...(await measured(Readable.from([JSON.stringify(inside)]), seal(), target('contents.json.enc'))) });
  await writeFile(join(partial, 'manifest.json'), JSON.stringify(signed({ format: 1, name, takenAt: new Date(started).toISOString(), parts }), null, 2), { mode: 0o600 });
  await rename(partial, join(folder, name)); // complete, or not there at all
  const sets = (await readdir(folder)).filter((f) => NAME.test(f)).sort();
  for (const old of outdated(sets, started, keep)) await rm(join(folder, old), { recursive: true });
  console.log(JSON.stringify({ backup: name, seconds: Math.round((Date.now() - started) / 1000), bytes: parts.reduce((n, p) => n + p.bytes, 0), clinics: inside.tables['core.tenants'] }));
} catch (e) {
  await rm(partial, { recursive: true, force: true });
  console.error(`BACKUP FAILED: ${e.message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
