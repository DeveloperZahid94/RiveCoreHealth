import { createHash, randomUUID } from 'node:crypto';
import { SITE_VIDEO_MB } from '@rivecore/contracts';
import express, { type Request, type RequestHandler, type Response } from 'express';
import sharp from 'sharp';
import { AppError } from '../../common/errors';
import { Slots } from '../../common/slots';
import { cleanFile } from './clean-file';
import { cleanVideo } from './clean-video';
import type { FileStore } from './file-store';

export const pictureBody = express.raw({ type: 'application/octet-stream', limit: '15mb' });
type Register = (id: string, mime: string, size: number, sha256: Buffer, save: () => Promise<void>) => Promise<unknown>;
/** A picture for a website: cleaned like every file, then small enough for a phone that opens the page. */
export async function takeSitePicture(files: FileStore, tenantId: string, req: Request, res: Response, register: Register): Promise<void> {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new AppError(400, 'file_type', 'Choose a picture');
  const clean = await cleanFile(req.body);
  if (clean.mime === 'application/pdf') throw new AppError(400, 'file_type', 'Use a JPEG, PNG or WebP picture');
  const bytes = await sharp(clean.bytes).resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  await keep(files, tenantId, res, 'image/webp', bytes, register);
}
async function keep(files: FileStore, tenantId: string, res: Response, mime: string, bytes: Buffer, register: Register): Promise<void> {
  const id = randomUUID();
  await register(id, mime, bytes.length, createHash('sha256').update(bytes).digest(), () => files.save(tenantId, id, bytes)).catch(async (e) => {
    await files.remove(tenantId, id).catch(() => undefined);
    throw e;
  });
  res.status(201).json({ id });
}

/** Two videos at once: each is held in memory while it is checked. The next one waits before its bytes are read. */
const videos = new Slots(2), body = express.raw({ type: 'application/octet-stream', limit: `${SITE_VIDEO_MB}mb` });
export const videoBody: RequestHandler = (req, res, next) => void videos.run('', () => new Promise<void>((done) => {
  res.once('close', done);
  if (req.destroyed) return done();
  body(req, res, next);
}));
/** A video for a website: checked and cleaned, not encoded again. */
export async function takeSiteVideo(files: FileStore, tenantId: string, req: Request, res: Response, register: Register): Promise<void> {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new AppError(400, 'file_type', 'Choose a video');
  await keep(files, tenantId, res, 'video/mp4', cleanVideo(req.body), register);
}
