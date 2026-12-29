import { createHash, randomUUID } from 'node:crypto';
import express, { type Request, type Response } from 'express';
import sharp from 'sharp';
import { AppError } from '../../common/errors';
import { cleanFile } from './clean-file';
import type { FileStore } from './file-store';

export const pictureBody = express.raw({ type: 'application/octet-stream', limit: '15mb' });
/** A picture for a website: cleaned like every file, then small enough for a phone that opens the page. */
export async function takeSitePicture(files: FileStore, tenantId: string, req: Request, res: Response, register: (id: string, mime: string, size: number, sha256: Buffer, save: () => Promise<void>) => Promise<unknown>): Promise<void> {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new AppError(400, 'file_type', 'Choose a picture');
  const clean = await cleanFile(req.body);
  if (clean.mime === 'application/pdf') throw new AppError(400, 'file_type', 'Use a JPEG, PNG or WebP picture');
  const bytes = await sharp(clean.bytes).resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer(), id = randomUUID();
  await register(id, 'image/webp', bytes.length, createHash('sha256').update(bytes).digest(), () => files.save(tenantId, id, bytes)).catch(async (e) => {
    await files.remove(tenantId, id).catch(() => undefined);
    throw e;
  });
  res.status(201).json({ id });
}
