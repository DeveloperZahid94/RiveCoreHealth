import express, { type RequestHandler, Router } from 'express';
import { z } from 'zod';
import { importBatchSchema, importInputSchema, importResultSchema, importRow, importUndoSchema } from '@rivecore/contracts';
import { idParam } from '../../common/http';
import { AppError } from '../../common/errors';
import { tenantContext } from '../../common/middleware/authenticate';
import type { Database } from '../../infrastructure/database/db';

/** Bringing a clinic in: files from an old system (CS-10, docs 10.6). Mounted before the ordinary limit for the size of a request. */
export function importRoutes(db: Database) {
  const router = Router();
  router.get('/imports', async (req, res) => void res.json(importBatchSchema.array().parse(await db.tenant(tenantContext(req), (call) => call('app.import_list')))));

  // One file at a time in a clinic and three in all, decided before the file is even read: each holds a connection for long.
  const running = new Set<string>();
  const one: RequestHandler = (req, res, next) => {
    const { tenantId } = tenantContext(req);
    if (running.has(tenantId)) throw new AppError(409, 'import_running', 'Another file is being brought in. Please wait until it is done.');
    if (running.size >= 3) throw new AppError(503, 'busy', 'Other clinics are bringing in files right now. Please try again in a minute.');
    running.add(tenantId);
    res.on('close', () => running.delete(tenantId));
    next();
  };

  // A review and the import itself are the same work; the review keeps nothing.
  router.post('/imports', one, express.json({ limit: '5mb' }), async (req, res) => {
    const { kind, placeId, file, duplicates, key, rows } = importInputSchema.parse(req.body);
    const today = new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10); // the latest day anywhere; the database looks closer
    const read = rows.map((r) => ({ n: r.n, made: importRow(kind, r.cells, today) }));
    const wrong = read.flatMap(({ n, made }) => (made.ok ? [] : [{ row: n, field: made.field, code: 'invalid_input' }]));
    const good = read.flatMap(({ n, made }) => (made.ok ? [{ n, x: made.x }] : []));
    const result = importResultSchema.parse(await db.tenant(tenantContext(req), (call) => call('app.import_run', kind, placeId, file, JSON.stringify(good), duplicates, key), IMPORT_SECONDS));
    res.status(result.id ? 201 : 200).json({ ...result, problems: [...result.problems, ...wrong].sort((a, b) => a.row - b.row) });
  });
  router.post('/imports/:id/undo', one, async (req, res) => {
    const id = z.uuid().parse(idParam(req));
    res.json(importUndoSchema.parse(await db.tenant(tenantContext(req), (call) => call('app.import_undo', id), IMPORT_SECONDS)));
  });
  return router;
}
const IMPORT_SECONDS = 120;
