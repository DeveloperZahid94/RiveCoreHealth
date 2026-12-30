import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { promisify } from 'node:util';
import yauzl, { type Entry, type ZipFile } from 'yauzl';

/** Reads a backup of a clinic. Used by the console and by `npm run clinic:restore`. */

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, TABLE = /^[a-z_]+\.[a-z0-9_]+$/;
const NOT_OURS = 'This is not a clinic backup';
interface Info { format: number; tenantId: string; tables: string[]; rows: Record<string, number>; madeAt?: string }
type Counts = Record<string, number>;

export class ClinicBackup {
  // Written out: the command runs this file without a compiler.
  private readonly zip: ZipFile;
  private readonly entries: Map<string, Entry>;
  readonly info: Info;
  private constructor(zip: ZipFile, entries: Map<string, Entry>, info: Info) {
    this.zip = zip;
    this.entries = entries;
    this.info = info;
  }

  static async open(file: string): Promise<ClinicBackup> {
    const zip = await (promisify(yauzl.open) as unknown as (f: string, o: object) => Promise<ZipFile>)(file, { lazyEntries: true, autoClose: false }).catch(() => { throw new Error(NOT_OURS); });
    try {
      const entries = new Map<string, Entry>();
      await new Promise<void>((done, fail) => {
        zip.on('entry', (e: Entry) => { entries.set(e.fileName, e); zip.readEntry(); }).on('end', () => done()).on('error', () => fail(new Error(NOT_OURS)));
        zip.readEntry();
      });
      const found = entries.get('backup.json');
      if (!found || found.uncompressedSize > 1_000_000) throw new Error(NOT_OURS);
      let text = '';
      for await (const chunk of (await read(zip, found)).setEncoding('utf8')) text += chunk;
      const info = JSON.parse(text) as Info;
      if (info.format !== 1 || !UUID.test(info.tenantId)) throw new Error('This backup has a format this version does not know');
      if (!info.tables.every((t) => TABLE.test(t) && entries.has(`json/${t}.json`))) throw new Error(`${NOT_OURS}: something is missing in it`);
      return new ClinicBackup(zip, entries, info);
    } catch (err) {
      zip.close();
      throw err;
    }
  }
  close = () => this.zip.close();
  get rows(): number { return Object.values(this.info.rows).reduce((a, n) => a + Number(n), 0); }
  /** The ids of the documents and pictures in it. */
  get files(): string[] { return [...this.entries.keys()].filter((n) => n.startsWith('files/')).map((n) => n.slice(6)).filter((id) => UUID.test(id)); }
  file = (id: string): Promise<Readable> => read(this.zip, this.entries.get(`files/${id}`) as Entry);

  /** The rows of a table as text, in batches. As they are, so numbers keep every digit. */
  async *batches(table: string): AsyncGenerator<string> {
    let batch: string[] = [];
    for await (const line of createInterface({ input: await read(this.zip, this.entries.get(`json/${table}.json`) as Entry), crlfDelay: Infinity })) {
      if (line.startsWith('{')) batch.push(line.replace(/,$/, ''));
      if (batch.length < 500) continue;
      yield `[${batch.join(',')}]`;
      batch = [];
    }
    if (batch.length) yield `[${batch.join(',')}]`;
  }
  /** Name and address of the clinic when the backup was made. */
  async clinic(): Promise<{ name: string; slug: string }> {
    for await (const rows of this.batches('core.tenants')) return (JSON.parse(rows) as { name: string; slug: string }[])[0];
    throw new Error(NOT_OURS);
  }
  /** Inside one transaction of the caller. Fails when not every row came back. */
  async putBack(insert: (table: string, rows: string) => Promise<unknown>, finish: () => Promise<Counts>): Promise<Counts> {
    for (const table of this.info.tables) for await (const rows of this.batches(table)) await insert(table, rows);
    const found = await finish(), wanted = this.info.rows;
    const wrong = Object.keys({ ...wanted, ...found }).filter((t) => Number(wanted[t] ?? 0) !== Number(found[t] ?? 0));
    if (wrong.length) throw new Error(`Not everything came back: ${wrong.join(', ')}`);
    return found;
  }
}
const read = (zip: ZipFile, entry: Entry): Promise<Readable> => new Promise((done, fail) => zip.openReadStream(entry, (err, stream) => (err ? fail(err) : done(stream))));
