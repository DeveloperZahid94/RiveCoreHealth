import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import type { FileStore } from './file-store';

export interface StoredFile {
  id: string;
  mime: string;
}

/** Sends a file that a database function has just allowed; 204 when there is none. `tenant`: from the token, or from that function. */
export const sendFile = (files: FileStore, tenant: (req: Request) => { tenantId: string }) => async (req: Request, res: Response, file: (StoredFile & { tenantId?: string }) | null) => {
  if (!file) return void res.status(204).end();
  const owner = file.tenantId ?? tenant(req).tenantId, bytes = file.mime.startsWith('video/') ? null : await files.read(owner, file.id);
  // Never run as a page, whatever is in it.
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Content-Disposition', 'attachment');
  res.type(file.mime);
  if (bytes) return void res.send(bytes);
  // A video comes in parts: a phone asks for the piece it is about to show, and Safari plays nothing without it.
  const size = await files.size(owner, file.id), asked = req.range(size, { combine: true });
  res.setHeader('Accept-Ranges', 'bytes');
  if (asked === -1) return void res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
  const part = Array.isArray(asked) && asked.type === 'bytes' ? asked[0] : undefined, { start, end } = part ?? { start: 0, end: size - 1 };
  if (part) res.status(206).setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  res.setHeader('Content-Length', end - start + 1);
  if (req.method === 'HEAD') return void res.end();
  // Whoever closes the page ends it halfway: nothing went wrong.
  await pipeline(await files.stream(owner, file.id, { start, end }), res).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw e; });
};
