import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { toCsv } from '@rivecore/domain';
import { ZipFile } from 'yazl';
import type { Call, Database } from '../database/db';
import type { FileStore } from '../files/file-store';

export interface ExportJob {
  id: string;
  tenantId: string;
  kind: 'clinic' | 'patient' | 'backup';
  clinic: string;
  tables: { name: string; columns: { name: string; type: string; target: string | null }[] }[];
}
interface StoredExportFile {
  id: string;
  mime: string;
  folder: string;
  title: string | null;
}
type Row = Record<string, unknown>;

const PAGE = 500;
const EXTENSION: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
/** Names inside the archive come from people: nothing that means something to a file system. */
// eslint-disable-next-line no-control-regex
const safe = (name: string) => name.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80) || '_';
const text = (value: unknown) => (value === null || value === undefined ? null : typeof value === 'object' ? JSON.stringify(value) : typeof value === 'number' ? value : String(value));

const README: Record<ExportJob['kind'], (clinic: string, at: string) => string> = {
  clinic: (clinic, at) => `All data of ${clinic}, as it was on ${at} (UTC).\r\n\r\ncsv/        one table per file, for a spreadsheet\r\njson/       the same tables, exactly as stored, for another program\r\nfiles/      documents and photos, in one folder per patient\r\ndictionary.csv  what each column is, and which table an id points to\r\n\r\nThis archive contains health information. Keep it in a safe place and delete it when you no longer need it.\r\n`,
  patient: (clinic, at) => `One patient's record at ${clinic}, as it was on ${at} (UTC).\r\n\r\ncsv/        one table per file, for a spreadsheet\r\njson/       the same tables, exactly as stored\r\nfiles/      documents and photos\r\nnames.csv   who and what the ids of people, branches and services stand for\r\ndictionary.csv  what each column is\r\n\r\nThis archive contains health information. Keep it in a safe place.\r\n`,
  backup: (clinic, at) => `Backup of ${clinic}, ${at} (UTC), made before its deletion.\r\n\r\nRestore it with: npm run clinic:restore -- --file <this file>\r\n`,
};

/**
 * Writes one archive to the file store while it is being read, so its size does not matter.
 * All tables are read in one snapshot: they fit together even while the clinic goes on working.
 */
export async function writeExport(db: Database, files: FileStore, job: ExportJob): Promise<{ rows: Record<string, number>; size: number; sha256: Buffer }> {
  const zip = new ZipFile(), hash = createHash('sha256'), rows: Record<string, number> = {};
  let size = 0;
  const counted = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      hash.update(chunk);
      done(null, chunk);
    },
  });
  const written = files.create(job.tenantId, job.id).then((out) => pipeline(zip.outputStream, counted, out));
  written.catch(() => undefined); // awaited below, together with what fills it
  /** The archive takes its entries one after the other; this is done when the entry has been read to its end. */
  const add = async (name: string, content: AsyncIterable<string>) => {
    const entry = Readable.from(content);
    zip.addReadStream(entry, name);
    await Promise.race([once(entry, 'end'), written]);
  };
  zip.on('error', (err: Error) => counted.destroy(err));
  // A copy given up halfway must not leave the archive waiting for ever.
  try {
    const stored = await db.snapshot({ requestId: `export-${job.id}` }, async (call) => {
      for (const t of job.tables) {
        if (job.kind !== 'backup') await add(`csv/${t.name}.csv`, csv(call, job, t));
        await add(`json/${t.name}.json`, json(call, job, t, rows));
      }
      if (job.kind === 'patient') {
        const names = await call<[string, string, string][]>('sys.export_names', job.id);
        zip.addBuffer(Buffer.from(toCsv([['kind', 'id', 'name'], ...names])), 'names.csv');
      }
      return call<StoredExportFile[]>('sys.export_files', job.id);
    });
    for (const f of stored) {
      // A backup keeps the id as the name, for the way back.
      const name = job.kind === 'backup' ? `files/${f.id}` : `files/${safe(f.folder || 'clinic')}/${safe(f.title ?? 'file')}-${f.id.slice(-8)}.${EXTENSION[f.mime] ?? 'bin'}`;
      const content = await files.stream(job.tenantId, f.id);
      zip.addReadStream(content, name, { compress: false });
      await Promise.race([once(content, 'end'), written]);
    }
    zip.addBuffer(Buffer.from(toCsv([['table', 'column', 'type', 'refers to'], ...job.tables.flatMap((t) => t.columns.map((c) => [t.name, c.name, c.type, c.target]))])), 'dictionary.csv');
    if (job.kind === 'backup') zip.addBuffer(Buffer.from(JSON.stringify({ format: 1, tenantId: job.tenantId, tables: job.tables.map((t) => t.name), rows })), 'backup.json');
    zip.addBuffer(Buffer.from(README[job.kind](job.clinic, new Date().toISOString().slice(0, 16).replace('T', ' '))), 'README.txt');
    zip.end();
    await written;
    return { rows, size, sha256: hash.digest() };
  } catch (err) {
    counted.destroy(err as Error);
    await written.catch(() => undefined);
    await files.remove(job.tenantId, job.id);
    throw err;
  }
}

async function* pages(call: Call<'sys'>, job: ExportJob, table: string): AsyncGenerator<Row[]> {
  for (let after: string | null = null; ; ) {
    const page: { rows: Row[]; next: string | null } = await call('sys.export_rows', job.id, table, after, PAGE);
    if (page.rows.length) yield page.rows;
    if (page.rows.length < PAGE) return;
    after = page.next;
  }
}
async function* csv(call: Call<'sys'>, job: ExportJob, t: ExportJob['tables'][number]): AsyncGenerator<string> {
  const names = t.columns.map((c) => c.name);
  yield toCsv([names]);
  for await (const rows of pages(call, job, t.name)) yield toCsv(rows.map((r) => names.map((n) => text(r[n])))).slice(1); // the mark at the start only once
}
async function* json(call: Call<'sys'>, job: ExportJob, t: ExportJob['tables'][number], counts: Record<string, number>): AsyncGenerator<string> {
  let n = 0;
  yield '[';
  for await (const rows of pages(call, job, t.name)) for (const r of rows) yield `${n++ ? ',' : ''}\n${JSON.stringify(r)}`;
  counts[t.name] = n;
  yield '\n]\n';
}
