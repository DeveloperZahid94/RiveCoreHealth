import { createWriteStream } from 'node:fs';
import { mkdir, open, readdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';

/** Where the bytes of uploaded files live. Private: only the API reads it, after an access check (P-2). */
export interface FileStore {
  save(tenantId: string, fileId: string, bytes: Buffer): Promise<void>;
  read(tenantId: string, fileId: string): Promise<Buffer>;
  remove(tenantId: string, fileId: string): Promise<void>;
  /** For archives, which can be larger than the memory. What was there under this id is replaced. */
  create(tenantId: string, fileId: string): Promise<Writable>;
  /** `part`: first and last byte. */
  stream(tenantId: string, fileId: string, part?: { start: number; end: number }): Promise<Readable>;
  size(tenantId: string, fileId: string): Promise<number>;
  /** Everything of a clinic that was deleted, except one file. */
  removeAll(tenantId: string, keep: string | null): Promise<void>;
}

/** A folder on this server. Object storage gets its own class when the hosting is chosen. */
export class DiskFileStore implements FileStore {
  private readonly root: string;
  constructor(folder: string) {
    this.root = resolve(folder);
  }
  /** Both ids are UUIDs made or checked by us, never a name from outside. */
  private path = (tenantId: string, fileId: string) => join(this.root, tenantId, fileId);

  async save(tenantId: string, fileId: string, bytes: Buffer): Promise<void> {
    const path = this.path(tenantId, fileId);
    await mkdir(dirname(path), { recursive: true });
    const file = await open(path, 'wx', 0o600); // never over an existing file
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
  }
  read = (tenantId: string, fileId: string) => readFile(this.path(tenantId, fileId));
  remove = (tenantId: string, fileId: string) => rm(this.path(tenantId, fileId), { force: true });

  async create(tenantId: string, fileId: string): Promise<Writable> {
    const path = this.path(tenantId, fileId);
    await mkdir(dirname(path), { recursive: true });
    return createWriteStream(path, { mode: 0o600, flush: true });
  }
  /** Opened before it is handed out, so a missing file is an error here and not halfway. */
  stream = async (tenantId: string, fileId: string, part?: { start: number; end: number }): Promise<Readable> => (await open(this.path(tenantId, fileId))).createReadStream(part);
  size = async (tenantId: string, fileId: string): Promise<number> => (await stat(this.path(tenantId, fileId))).size;
  async removeAll(tenantId: string, keep: string | null): Promise<void> {
    const folder = join(this.root, tenantId), names = await readdir(folder).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? [] : Promise.reject(e)));
    await Promise.all(names.filter((n) => n !== keep).map((n) => rm(join(folder, n), { recursive: true, force: true })));
    if (!keep) await rm(folder, { recursive: true, force: true });
  }
}
