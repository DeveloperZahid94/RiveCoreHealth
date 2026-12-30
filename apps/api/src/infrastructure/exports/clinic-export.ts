import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { toCsv } from '@rivecore/domain';
import { ZipFile } from 'yazl';
import type { Call, Database } from '../database/db';
import type { FileStore } from '../files/file-store';
import { type Cell, finishWorkbook, SHEET_END, SHEET_ROWS, sheetName, sheetPath, sheetRow, sheetStart } from './xlsx';

export interface ExportJob {
  id: string;
  tenantId: string;
  kind: 'clinic' | 'patient' | 'backup' | 'excel';
  clinic: string;
  slug: string;
  /** The clinic is deleted once this backup is safe. */
  thenDelete: boolean;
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

const README: Record<Exclude<ExportJob['kind'], 'excel'>, (clinic: string, at: string) => string> = {
  clinic: (clinic, at) => `All data of ${clinic}, as it was on ${at} (UTC).\r\n\r\ncsv/        one table per file, for a spreadsheet\r\njson/       the same tables, exactly as stored, for another program\r\nfiles/      documents and photos, in one folder per patient\r\ndictionary.csv  what each column is, and which table an id points to\r\n\r\nThis archive contains health information. Keep it in a safe place and delete it when you no longer need it.\r\n`,
  patient: (clinic, at) => `One patient's record at ${clinic}, as it was on ${at} (UTC).\r\n\r\ncsv/        one table per file, for a spreadsheet\r\njson/       the same tables, exactly as stored\r\nfiles/      documents and photos\r\nnames.csv   who and what the ids of people, branches and services stand for\r\ndictionary.csv  what each column is\r\n\r\nThis archive contains health information. Keep it in a safe place.\r\n`,
  backup: (clinic, at) => `Backup of ${clinic}, ${at} (UTC).\r\n\r\nRestore it in the console (Operations, Restore), or on the server with: npm run clinic:restore -- --file <this file>\r\n\r\nThis archive contains health information. Keep it in a safe place.\r\n`,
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
    if (job.kind === 'excel') {
      await db.snapshot({ requestId: `export-${job.id}` }, (call) => workbook(zip, add, call, job, rows));
      zip.end();
      await written;
      return { rows, size, sha256: hash.digest() };
    }
    const kind = job.kind, stored = await db.snapshot({ requestId: `export-${job.id}` }, async (call) => {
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
    if (job.kind === 'backup') zip.addBuffer(Buffer.from(JSON.stringify({ format: 1, madeAt: new Date().toISOString(), tenantId: job.tenantId, tables: job.tables.map((t) => t.name), rows })), 'backup.json');
    zip.addBuffer(Buffer.from(README[kind](job.clinic, new Date().toISOString().slice(0, 16).replace('T', ' '))), 'README.txt');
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
/** Tables as people call them: "patient.health_items" is "Health items". */
const title = (table: string) => { const t = table.split('.')[1].replaceAll('_', ' '); return t[0].toUpperCase() + t.slice(1); };
/** One sheet for each table that holds something, and a first one that says what is where. */
async function workbook(zip: ZipFile, add: (name: string, content: AsyncIterable<string>) => Promise<void>, call: Call<'sys'>, job: ExportJob, counts: Record<string, number>): Promise<void> {
  const used = new Set<string>(['contents']), names = ['Contents'], contents: Cell[][] = [];
  for (const t of job.tables) {
    const source = pages(call, job, t.name), columns = t.columns.map((c) => c.name);
    let page = await source.next(), at = 0, n = 0;
    counts[t.name] = 0;
    while (!page.done) {
      const sheet = names.push(sheetName(title(t.name), used)), first = page;
      const write = async function* () {
        let lines = 0;
        page = first;
        yield sheetStart(columns.map((c) => Math.min(40, Math.max(12, c.length + 3)))) + sheetRow(columns, true);
        while (!page.done && lines < SHEET_ROWS) {
          const rows: Row[] = page.value;
          yield rows.map((r) => sheetRow(columns.map((c) => text(r[c])))).join('');
          lines += rows.length;
          n += rows.length;
          page = await source.next();
        }
        yield SHEET_END;
      };
      await add(sheetPath(sheet), write());
      contents.push([names[sheet - 1], n - at]);
      at = n;
    }
    counts[t.name] = n;
  }
  const lines = [[job.clinic, null], [`As it was on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} (UTC)`, null], ['This file contains health information. Keep it in a safe place and delete it when you no longer need it.', null], [null, null], ['Sheet', 'Rows'], ...contents] as Cell[][];
  zip.addBuffer(Buffer.from(sheetStart([60, 12]) + lines.map((l, i) => sheetRow(l, i === 0 || i === 4)).join('') + SHEET_END), sheetPath(1));
  finishWorkbook(zip, names);
}
async function* json(call: Call<'sys'>, job: ExportJob, t: ExportJob['tables'][number], counts: Record<string, number>): AsyncGenerator<string> {
  let n = 0;
  yield '[';
  for await (const rows of pages(call, job, t.name)) for (const r of rows) yield `${n++ ? ',' : ''}\n${JSON.stringify(r)}`;
  counts[t.name] = n;
  yield '\n]\n';
}
