import type { RequestHandler } from 'express';
import type { ServiceNotice } from '@rivecore/contracts';
import type { Database } from '../../infrastructure/database/db';
import { AppError } from '../errors';

const TRUST_MS = 5_000;
interface Stop { message: string; startsAt: string; until: string | null; patients: boolean }

/** Maintenance (docs 9.6): from the moment that was set, staff cannot work, and patients neither where that was chosen. The console always can. */
export class ServiceGate {
  private stop: Stop | null = null;
  private until = 0;
  constructor(private readonly db: Database) {}

  private async planned(): Promise<Stop | null> {
    if (this.until < Date.now()) {
      const found = await this.db.system({ requestId: 'service-check' }, (call) => call<Stop | null>('sys.service_stop_get'));
      this.stop = found?.startsAt ? found : null;
      this.until = Date.now() + TRUST_MS;
    }
    return this.stop;
  }
  /** Call after a change, so this server asks again. */
  recheck(): void {
    this.until = 0;
  }
  async notice(): Promise<ServiceNotice | null> {
    const s = await this.planned();
    return s && { message: s.message, startsAt: s.startsAt, until: s.until };
  }
  for = (who: 'staff' | 'patients'): RequestHandler => async (_req, res, next) => {
    const s = await this.planned();
    if (!s || new Date(s.startsAt).getTime() > Date.now() || (who === 'patients' && !s.patients)) return next();
    res.setHeader('Retry-After', '60');
    // What the team wrote is for the clinics; a patient only learns that it does not work now.
    throw new AppError(503, 'maintenance', who === 'staff' ? s.message : 'This is not available for a short time. Please try again later.');
  };
}
