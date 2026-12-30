import { type CookieOptions, type Response, Router } from 'express';
import { API_BASE, type Download } from '@rivecore/contracts';
import type { FileStore } from '../../infrastructure/files/file-store';
import { AppError } from '../errors';
import { idParam } from '../http';
import type { SecretBox } from './secrets';

export interface ReadyFile {
  tenantId: string;
  id: string;
  size: number;
  name: string;
}
const VALID_MS = 60_000;

/**
 * Large archives go to the browser's own download, not through the page's memory. The page proves
 * who asks (session and password); this answers with an address and a sealed cookie for exactly
 * that file, for one minute. Nothing secret is in the address.
 */
export class Downloads {
  private readonly options: CookieOptions;
  constructor(private readonly box: SecretBox, private readonly files: FileStore, production: boolean) {
    this.options = { httpOnly: true, secure: production, sameSite: 'strict' };
  }
  allow(res: Response, file: ReadyFile): void {
    const path = `${API_BASE}/download/${file.id}`;
    res.cookie('rc_download', this.box.encrypt(JSON.stringify({ ...file, until: Date.now() + VALID_MS }), `download:${file.id}`), { ...this.options, path, maxAge: VALID_MS });
    res.json({ url: path } satisfies Download);
  }
  routes() {
    const router = Router();
    router.get('/download/:id', async (req, res) => {
      const id = idParam(req), sealed = /(?:^|;\s*)rc_download=([^;]+)/.exec(req.get('cookie') ?? '')?.[1];
      let file: (ReadyFile & { until: number }) | null = null;
      try {
        if (sealed) file = JSON.parse(this.box.decrypt(decodeURIComponent(sealed), `download:${id}`));
      } catch { /* not ours, or for another file */ }
      if (!file || file.until < Date.now()) throw new AppError(404, 'link_expired', 'This download is over. Ask for it again.');
      const content = await this.files.stream(file.tenantId, file.id);
      res.setHeader('Content-Length', file.size);
      res.attachment(file.name).type(file.name.endsWith('.xlsx') ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/zip');
      content.on('error', () => res.destroy()).pipe(res);
      res.on('close', () => content.destroy());
    });
    return router;
  }
}
