import type { Logger } from 'pino';
import { hashToken, newToken } from './common/security/secrets';
import type { Call, Database } from './infrastructure/database/db';
import type { FileStore } from './infrastructure/files/file-store';
import type { LiveEvent, LiveUpdates } from './infrastructure/live/live-updates';
import { appointmentMail, type AppointmentNotice } from './infrastructure/mail/mailer';
import type { RetryingMailer } from './infrastructure/mail/retrying-mailer';

export interface WorkerDeps {
  db: Database;
  mailer: Pick<RetryingMailer, 'send' | 'retry'>;
  files: FileStore;
  live: LiveUpdates;
  appUrl: string;
  logger: Logger;
}

/**
 * What the API does on its own (docs 2.11). The database decides what is due and hands each
 * piece to one worker only, so a job can run too often but never twice. Jobs run in turn with
 * themselves, and one that fails is simply tried at its next time.
 */
export class Worker {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly running = new Map<string, Promise<void>>();
  private stopped = false;
  constructor(private readonly d: WorkerDeps) {}

  start(): void {
    this.every(1, 'events', () => this.events());
    this.every(10, 'mail', () => this.mail());
    this.every(60, 'reminders', () => this.system((call) => call('sys.notifications_plan')));
    this.every(3600, 'housekeeping', () => this.housekeeping());
  }
  /** Resolves when what is running now has finished. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.timers.forEach((t) => clearTimeout(t));
    await Promise.all(this.running.values());
  }

  async events(): Promise<void> {
    this.d.live.publish(await this.system((call) => call<LiveEvent[]>('sys.outbox_take', 500)));
  }
  async mail(): Promise<void> {
    await this.d.mailer.retry();
    while (!this.stopped) {
      const token = newToken();
      const notice = await this.system((call) => call<AppointmentNotice | null>('sys.notification_claim', hashToken(token)));
      if (!notice) return;
      const sent = await this.d.mailer.send(appointmentMail(notice, this.d.appUrl, token));
      await this.system((call) => call('sys.notification_done', notice.id, sent));
    }
  }
  async housekeeping(): Promise<void> {
    await this.system((call) => call('sys.housekeeping'));
    await this.system(async (call) => {
      const unused = await call<{ tenantId: string; id: string }[]>('sys.unused_files_take', 200);
      // Inside the transaction: if a file cannot be removed, it is not forgotten either.
      for (const f of unused) await this.d.files.remove(f.tenantId, f.id);
    });
  }

  private system = <T>(work: (call: Call<'sys'>) => Promise<T>) => this.d.db.system({ requestId: 'worker' }, work);
  private every(seconds: number, name: string, job: () => Promise<unknown>): void {
    let failing = false;
    const run = async () => {
      try {
        await job();
        failing = false;
      } catch (err) {
        // Once per breakdown, and only the kind of failure: a message can hold personal data (P-1).
        if (!failing) this.d.logger.error({ job: name, code: (err as { code?: string }).code }, 'Background job failed');
        failing = true;
      }
      if (!this.stopped) next();
    };
    const next = () => this.timers.set(name, setTimeout(() => this.running.set(name, run()), seconds * 1000));
    next();
  }
}
