import { z } from 'zod';
import { proofSchema } from './administration';

/** Tools of the Super Admin console: maintenance, the people of a clinic, backups, and the database page (docs 9.6, 9.7, 10.7). */

const count = z.number().int(), version = count.positive(), at = z.iso.datetime({ offset: true });

// ---- Maintenance
export const serviceStopSchema = z.object({ on: z.boolean(), message: z.string().nullable(), startsAt: z.string().nullable(), until: z.string().nullable(), patients: z.boolean(), version: count });
export type ServiceStop = z.infer<typeof serviceStopSchema>;
export const serviceStopInputSchema = z.object({ version, stop: z.object({ message: z.string().trim().min(3).max(500), startsAt: at, until: at.nullable(), patients: z.boolean() }).nullable() });
export type ServiceStopInput = z.infer<typeof serviceStopInputSchema>;

// ---- People
export const clinicPersonSchema = z.object({
  id: z.uuid(), fullName: z.string(), email: z.string(), status: z.string(), roles: z.array(z.string()), online: z.boolean(), lastSignInAt: z.string().nullable(), /** A password given by hand that was not changed yet. */ temporary: z.string().nullable(),
});
export type ClinicPerson = z.infer<typeof clinicPersonSchema>;
export const viewAsSchema = proofSchema.extend({ reason: z.string().trim().min(10).max(500), minutes: count.min(15).max(240) });
export type ViewAs = z.input<typeof viewAsSchema>;

// ---- Backups
export const BACKUP_KINDS = ['backup', 'excel'] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];
export const backupStartSchema = z.object({ kind: z.enum(BACKUP_KINDS) });
export const backupSchema = z.object({
  id: z.uuid(), kind: z.enum(BACKUP_KINDS), status: z.enum(['queued', 'working', 'ready', 'failed', 'gone']), sizeBytes: count.nullable(), createdAt: z.string(), expiresAt: z.string().nullable(), downloadedAt: z.string().nullable(), rows: count,
  /** The clinic is deleted as soon as this one is safe. */
  deleting: z.boolean(), error: z.string().nullable(),
});
export type Backup = z.infer<typeof backupSchema>;
export const clinicDeleteSchema = proofSchema.extend({ slug: z.string().max(60), reason: z.string().trim().min(3).max(500) });
export type ClinicDelete = z.infer<typeof clinicDeleteSchema>;
/** What is inside a file that was uploaded for a restore. `status`: of the clinic as it is now; null: it was deleted. */
export const restoreFoundSchema = z.object({ id: z.uuid(), clinicId: z.uuid(), name: z.string(), slug: z.string(), madeAt: z.string().nullable(), rows: count, files: count, status: z.string().nullable() });
export type RestoreFound = z.infer<typeof restoreFoundSchema>;

// ---- The database
export const databaseHealthSchema = z.object({
  version: z.string(), startedAt: z.string(), sizeBytes: count, cacheHit: z.number().nullable(), commits: count, rollbacks: count, deadlocks: count, migration: z.string(),
  connections: z.object({ max: count, total: count, active: count, stuck: count, waiting: count, longestSeconds: count }),
  tables: z.array(z.object({ name: z.string(), rows: count, dead: count, bytes: count, indexBytes: count, cleanedAt: z.string().nullable(), needsCleaning: z.boolean() })),
});
export type DatabaseHealth = z.infer<typeof databaseHealthSchema>;
export const sqlTablesSchema = z.object({
  tables: z.array(z.object({ name: z.string(), patients: z.boolean(), change: z.boolean(), columns: z.array(z.object({ name: z.string(), type: z.string() })) })), clinics: z.array(z.object({ id: z.uuid(), name: z.string() })),
  changes: z.array(z.object({ id: z.uuid(), at: z.string(), admin: z.string(), clinic: z.string().nullable(), statement: z.string(), rows: count })),
});
export type SqlTables = z.infer<typeof sqlTablesSchema>;
export const sqlRunSchema = z.object({ sql: z.string().trim().min(1).max(20_000), clinicId: z.uuid().nullable() });
export const sqlChangeSchema = proofSchema.extend({ ...sqlRunSchema.shape, rows: count.min(0) });
export const sqlRowsSchema = z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string().nullable())), more: z.boolean() });
export type SqlRows = z.infer<typeof sqlRowsSchema>;
export const sqlTrialSchema = z.object({ rows: count, sample: z.array(z.record(z.string(), z.unknown())) });
export type SqlTrial = z.infer<typeof sqlTrialSchema>;
