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
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import pg from 'pg';
import yauzl from 'yauzl';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export async function restoreClinic({ file, connectionString, filesDir }) {
  const zip = await promisify(yauzl.open)(file, { lazyEntries: true, autoClose: false });
  const entries = new Map();
  await new Promise((done, fail) => {
    zip.on('entry', (e) => (entries.set(e.fileName, e), zip.readEntry())).on('end', done).on('error', fail);
    zip.readEntry();
  });
  const read = promisify(zip.openReadStream.bind(zip));
  const text = async (name) => {
    if (!entries.has(name)) throw new Error(`This is not a clinic backup: ${name} is missing`);
    let s = '';
    for await (const chunk of (await read(entries.get(name))).setEncoding('utf8')) s += chunk;
    return s;
  };
  const info = JSON.parse(await text('backup.json'));
  if (info.format !== 1 || !UUID.test(info.tenantId)) throw new Error('This backup has a format this version does not know');

  const db = new pg.Client({ connectionString }), folder = join(filesDir, info.tenantId), written = [];
  await db.connect();
  try {
    await db.query('BEGIN');
    if ((await db.query('SELECT 1 FROM core.tenants WHERE id = $1', [info.tenantId])).rowCount) throw new Error('This clinic is still there');
    for (const table of info.tables) {
      let batch = [];
      const flush = async () => {
        if (batch.length) await db.query('SELECT auth.restore_rows($1, $2)', [table, `[${batch.join(',')}]`]);
        batch = [];
      };
      if (!entries.has(`json/${table}.json`)) throw new Error(`This is not a clinic backup: ${table} is missing`);
      // One row on each line, passed on as it is, so numbers keep every digit.
      for await (const line of createInterface({ input: await read(entries.get(`json/${table}.json`)), crlfDelay: Infinity })) {
        if (line.startsWith('{')) batch.push(line.replace(/,$/, ''));
        if (batch.length === 500) await flush();
      }
      await flush();
    }
    const { rows: [{ found }] } = await db.query('SELECT auth.restore_finish($1) AS found', [info.tenantId]);
    const wrong = Object.keys({ ...info.rows, ...found }).filter((t) => Number(info.rows[t] ?? 0) !== Number(found[t] ?? 0));
    if (wrong.length) throw new Error(`Not everything came back: ${wrong.join(', ')}`);
    await mkdir(folder, { recursive: true });
    for (const [name, entry] of entries) {
      const id = name.startsWith('files/') ? name.slice(6) : '';
      if (!UUID.test(id)) continue;
      written.push(join(folder, id));
      await pipeline(await read(entry), createWriteStream(join(folder, id), { mode: 0o600 }));
    }
    await db.query('COMMIT');
    return { tenantId: info.tenantId, rows: Object.values(found).reduce((a, n) => a + Number(n), 0), files: written.length };
  } catch (e) {
    await Promise.all(written.map((path) => rm(path, { force: true })));
    throw e;
  } finally {
    await db.end(); // without COMMIT nothing is kept
    zip.close();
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
