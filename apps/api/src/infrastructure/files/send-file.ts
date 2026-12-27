import type { Request, Response } from 'express';
import type { FileStore } from './file-store';

export interface StoredFile {
  id: string;
  mime: string;
}

/** Sends a file that a database function has just allowed; 204 when there is none. `tenant`: from the token, or from that function. */
export const sendFile = (files: FileStore, tenant: (req: Request) => { tenantId: string }) => async (req: Request, res: Response, file: (StoredFile & { tenantId?: string }) | null) => {
  if (!file) return void res.status(204).end();
  const bytes = await files.read(file.tenantId ?? tenant(req).tenantId, file.id);
  // Never run as a page, whatever is in it.
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Content-Disposition', 'attachment');
  res.type(file.mime).send(bytes);
};
