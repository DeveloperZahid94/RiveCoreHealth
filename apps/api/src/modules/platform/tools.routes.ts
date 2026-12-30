import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { type Request, Router } from 'express';
import { DatabaseError } from 'pg';
import {
  backupSchema, backupStartSchema, clinicDeleteSchema, clinicPersonSchema, databaseHealthSchema, proofSchema, type RestoreFound, restoreFoundSchema, serviceStopInputSchema, serviceStopSchema,
  sqlChangeSchema, sqlRowsSchema, sqlRunSchema, sqlTablesSchema, sqlTrialSchema, type TemporaryPassword, viewAsSchema,
} from '@rivecore/contracts';
import { checkSql } from '@rivecore/domain';
import { z } from 'zod';
import { AppError } from '../../common/errors';
import { idParam } from '../../common/http';
import { platformContext } from '../../common/middleware/authenticate';
import type { Downloads, ReadyFile } from '../../common/security/downloads';
import { hashPassword } from '../../common/security/passwords';
import { hashToken, newTemporaryPassword, newToken } from '../../common/security/secrets';
import type { ServiceGate } from '../../common/security/service-gate';
import type { SessionGuard } from '../../common/security/session-guard';
import type { Call, Database } from '../../infrastructure/database/db';
import { ClinicBackup } from '../../infrastructure/exports/clinic-restore';
import type { FileStore } from '../../infrastructure/files/file-store';
import type { Prove } from './prove';

const MAX_UPLOAD = 4 * 1024 ** 3, DAY = 86_400_000;

/** Tools of the Super Admin console: maintenance, people of a clinic, backups and restores, and the database page. */
export function toolRoutes({ db, files, guard, gate, downloads, prove, uploadsDir }: { db: Database; files: FileStore; guard: SessionGuard; gate: ServiceGate; downloads: Downloads; prove: Prove; uploadsDir: string }) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'plat'>) => Promise<T>) => db.platform(platformContext(req), work);

  // ---- Maintenance
  router.get('/maintenance', async (req, res) => void res.json(serviceStopSchema.parse(await run(req, (call) => call('plat.service_stop_get')))));
  router.put('/maintenance', async (req, res) => {
    const { version, stop } = serviceStopInputSchema.parse(req.body);
    await run(req, (call) => call('plat.service_stop_set', version, stop));
    gate.recheck();
    res.status(204).end();
  });

  // ---- The people of a clinic
  router.get('/clinics/:id/people', async (req, res) => {
    const id = idParam(req);
    res.json(clinicPersonSchema.array().parse(await run(req, (call) => call('plat.people_list', id))));
  });
  router.post('/clinics/:id/people/:userId/temporary-password', prove.limit, async (req, res) => {
    const id = idParam(req), userId = idParam(req, 'userId');
    await prove.check(req, proofSchema.parse(req.body));
    const password = newTemporaryPassword(), hash = await hashPassword(password);
    const until = await run(req, (call) => call<string>('plat.person_temporary_password', id, userId, hash));
    guard.recheck();
    res.json({ password, until } satisfies TemporaryPassword);
  });
  router.post('/clinics/:id/people/:userId/view', prove.limit, async (req, res) => {
    const id = idParam(req), userId = idParam(req, 'userId'), { reason, minutes, ...proof } = viewAsSchema.parse(req.body);
    await prove.check(req, proof);
    const code = newToken();
    await run(req, (call) => call('plat.support_view_as', id, userId, reason, minutes, hashToken(code)));
    guard.recheck();
    res.json({ code });
  });

  // ---- Backups
  router.get('/clinics/:id/backups', async (req, res) => {
    const id = idParam(req);
    res.json(backupSchema.array().parse(await run(req, (call) => call('plat.backup_list', id))));
  });
  router.post('/clinics/:id/backups', async (req, res) => {
    const id = idParam(req), { kind } = backupStartSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('plat.backup_start', id, kind)) });
  });
  router.post('/clinics/:id/backups/:backupId/download', prove.limit, async (req, res) => {
    const id = idParam(req), backup = idParam(req, 'backupId');
    await prove.check(req, proofSchema.parse(req.body));
    downloads.allow(res, await run(req, (call) => call<ReadyFile>('plat.backup_open', id, backup)));
  });
  // The clinic closes now; the worker makes the backup, checks it, and deletes.
  router.post('/clinics/:id/delete', prove.limit, async (req, res) => {
    const id = idParam(req), { slug, reason, ...proof } = clinicDeleteSchema.parse(req.body);
    await prove.check(req, proof);
    await run(req, (call) => call('plat.tenant_delete', id, slug, reason));
    guard.recheck();
    res.status(202).end();
  });
  router.post('/clinics/:id/delete/cancel', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('plat.tenant_delete_cancel', id));
    res.status(204).end();
  });

  // ---- Restores: first the file is looked into, then a person confirms
  const upload = (id: string) => join(uploadsDir, `${id}.zip`);
  const look = async (req: Request, id: string, path: string): Promise<RestoreFound> => {
    const backup = await ClinicBackup.open(path).catch((err: Error) => { throw new AppError(422, 'not_a_backup', err.message); });
    try {
      const { name, slug } = await backup.clinic();
      const now = await run(req, (call) => call<{ status: string | null; taken: boolean }>('plat.restore_check', backup.info.tenantId, slug));
      if (now.taken) throw new AppError(409, 'slug_taken', `Another clinic uses the address "${slug}" now. Change that first.`);
      return restoreFoundSchema.parse({ id, clinicId: backup.info.tenantId, name, slug, madeAt: backup.info.madeAt ?? null, rows: backup.rows, files: backup.files.length, status: now.status });
    } finally {
      backup.close();
    }
  };
  /** Files nobody confirmed are gone after a day. */
  const tidy = async () => {
    await mkdir(uploadsDir, { recursive: true });
    for (const name of await readdir(uploadsDir)) if (Date.now() - (await stat(join(uploadsDir, name))).mtimeMs > DAY) await rm(join(uploadsDir, name), { force: true });
  };
  router.post('/restores', prove.limit, async (req, res) => {
    await run(req, (call) => call('plat.restore_check', null, '')); // a Super Admin, before the first byte is stored
    await tidy();
    const id = randomUUID();
    let size = 0;
    const count = new Transform({ transform: (chunk: Buffer, _e, done) => ((size += chunk.length) > MAX_UPLOAD ? done(new AppError(413, 'too_large', 'This file is too large')) : done(null, chunk)) });
    try {
      await pipeline(req, count, createWriteStream(upload(id), { mode: 0o600 }));
      res.status(201).json(await look(req, id, upload(id)));
    } catch (err) {
      await rm(upload(id), { force: true });
      throw err;
    }
  });
  // From a backup that is still here, of a clinic or of a deleted one.
  router.post('/clinics/:id/backups/:backupId/restore', async (req, res) => {
    const tenant = idParam(req), backupId = idParam(req, 'backupId');
    const file = await run(req, (call) => call<ReadyFile>('plat.backup_open', tenant, backupId));
    if (file.name.endsWith('.xlsx')) throw new AppError(422, 'not_a_backup', 'An Excel file cannot be restored. Choose a backup.');
    await tidy();
    const id = randomUUID();
    await pipeline(await files.stream(file.tenantId, file.id), createWriteStream(upload(id), { mode: 0o600 }));
    res.status(201).json(await look(req, id, upload(id)));
  });
  router.post('/restores/:id', prove.limit, async (req, res) => {
    const id = idParam(req), { slug, ...proof } = proofSchema.extend({ slug: z.string().max(60) }).parse(req.body);
    await prove.check(req, proof);
    const found = await look(req, id, upload(id));
    if (found.slug !== slug) throw new AppError(422, 'slug_mismatch', 'The name does not match');
    const backup = await ClinicBackup.open(upload(id)), written: string[] = [], tenant = found.clinicId;
    try {
      await db.platform(platformContext(req), async (call) => {
        await call('plat.restore_begin', tenant);
        await backup.putBack((table, rows) => call('plat.restore_rows', table, rows), () => call<Record<string, number>>('plat.restore_finish', tenant));
        // Inside the transaction: without its files the clinic is not back either. A file never changes, so one that is still there stays.
        for (const file of backup.files) {
          const there = await files.stream(tenant, file).then((s) => (s.destroy(), true), () => false);
          if (there) continue;
          written.push(file);
          await pipeline(await backup.file(file), await files.create(tenant, file));
        }
      }, 600);
    } catch (err) {
      for (const file of written) await files.remove(tenant, file);
      throw err;
    } finally {
      backup.close();
    }
    await rm(upload(id), { force: true });
    guard.recheck();
    res.json({ clinicId: tenant });
  });

  // ---- The database page
  /** What PostgreSQL says about a statement is for the person who typed it. Our own errors go their usual way. */
  const said = (err: unknown): never => {
    if (err instanceof DatabaseError && err.code && !err.code.startsWith('RC')) {
      const text = { 42501: 'This table can be read here, but not changed.', 57014: 'This took too long and was stopped. Ask for less, or add a WHERE.', 25006: 'This would change something. Use UPDATE or DELETE, which show you the rows first.' }[err.code] ?? err.message;
      throw new AppError(422, 'sql_failed', text);
    }
    throw err;
  };
  router.get('/database/health', async (req, res) => void res.json(databaseHealthSchema.parse(await run(req, (call) => call('plat.database_health')))));
  router.get('/database/tables', async (req, res) => void res.json(sqlTablesSchema.parse(await run(req, (call) => call('plat.sql_tables')))));
  router.post('/database/run', async (req, res) => {
    const { sql: typed, clinicId } = sqlRunSchema.parse(req.body), found = checkSql(typed);
    if (found.kind === 'refused') throw new AppError(422, 'sql_refused', found.reason);
    if (found.kind === 'read') res.json({ kind: 'read', result: sqlRowsSchema.parse(await run(req, (call) => call('plat.sql_read', found.sql, clinicId)).catch(said)) });
    else res.json({ kind: 'write', trial: sqlTrialSchema.parse(await run(req, (call) => call('plat.sql_write', found.sql, clinicId, null)).catch(said)) });
  });
  router.post('/database/change', prove.limit, async (req, res) => {
    const { sql: typed, clinicId, rows, ...proof } = sqlChangeSchema.parse(req.body), found = checkSql(typed);
    if (found.kind !== 'write') throw new AppError(422, 'sql_refused', 'Only UPDATE and DELETE change something');
    await prove.check(req, proof);
    res.json(sqlTrialSchema.parse(await run(req, (call) => call('plat.sql_write', found.sql, clinicId, rows)).catch(said)));
  });
  return router;
}
