import { mkdir, open, readFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

/** Where the bytes of uploaded files live. Private: only the API reads it, after an access check (P-2). */
export interface FileStore {
  save(tenantId: string, fileId: string, bytes: Buffer): Promise<void>;
  read(tenantId: string, fileId: string): Promise<Buffer>;
  remove(tenantId: string, fileId: string): Promise<void>;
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
}
