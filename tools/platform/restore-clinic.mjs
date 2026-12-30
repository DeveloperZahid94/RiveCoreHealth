#!/usr/bin/env node
/**
 * npm run clinic:restore -- --file demo-backup.zip
 * Brings back a clinic that was deleted, from the backup made before its deletion. All or nothing.
 * Passwords were never in the backup: everyone chooses a new one with "Forgot password".
 * The clinic comes back closed; open it again in the console.
 */
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { ClinicBackup } from '../../apps/api/src/infrastructure/exports/clinic-restore.ts';

export async function restoreClinic({ file, connectionString, filesDir }) {
  const backup = await ClinicBackup.open(file), id = backup.info.tenantId;
  const db = new pg.Client({ connectionString }), folder = join(filesDir, id), written = [];
  await db.connect();
  try {
    await db.query('BEGIN');
    if ((await db.query('SELECT 1 FROM core.tenants WHERE id = $1', [id])).rowCount) throw new Error('This clinic is still there. Restore it in the console, which replaces it.');
    const found = await backup.putBack((table, rows) => db.query('SELECT auth.restore_rows($1, $2)', [table, rows]), async () => (await db.query('SELECT auth.restore_finish($1) AS found', [id])).rows[0].found);
    await mkdir(folder, { recursive: true });
    for (const name of backup.files) {
      written.push(join(folder, name));
      await pipeline(await backup.file(name), createWriteStream(join(folder, name), { mode: 0o600 }));
    }
    await db.query('COMMIT');
    return { tenantId: id, rows: Object.values(found).reduce((a, n) => a + Number(n), 0), files: written.length };
  } catch (e) {
    await Promise.all(written.map((path) => rm(path, { force: true })));
    throw e;
  } finally {
    await db.end(); // without COMMIT nothing is kept
    backup.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = resolve(import.meta.dirname, '..', '..');
  if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
  const { values: { file } } = parseArgs({ options: { file: { type: 'string' } } });
  if (!file || !process.env.DATABASE_MIGRATION_URL) {
    console.error('Usage: npm run clinic:restore -- --file <backup.zip>');
    process.exit(1);
  }
  try {
    const r = await restoreClinic({ file: resolve(process.env.INIT_CWD ?? '.', file), connectionString: process.env.DATABASE_MIGRATION_URL, filesDir: resolve(root, process.env.FILES_DIR ?? 'var/files') });
    console.log(`Clinic ${r.tenantId} is back: ${r.rows} rows and ${r.files} files. It is closed; open it in the console.`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
