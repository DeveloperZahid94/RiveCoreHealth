import type { Logger } from 'pino';
import type { PatientMessage } from '@rivecore/contracts';
import { hashToken, newToken } from './common/security/secrets';
import type { Call, Database } from './infrastructure/database/db';
import { type ExportJob, writeExport } from './infrastructure/exports/clinic-export';
import type { FileStore } from './infrastructure/files/file-store';
import type { LiveEvent, LiveUpdates } from './infrastructure/live/live-updates';
import { appointmentMail, type AppointmentNotice, ownerMail, type OwnerNotice, whatsappValues } from './infrastructure/mail/mailer';
import type { RetryingMailer } from './infrastructure/mail/retrying-mailer';
import type { ClinicMessenger } from './infrastructure/messages/clinic-messenger';

export interface WorkerDeps {
  db: Database;
  mailer: Pick<RetryingMailer, 'send' | 'retry'>;
  messages: Pick<ClinicMessenger, 'mail' | 'whatsapp'>;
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
    this.every(30, 'online bookings', () => this.system((call) => call('sys.holds_release')));
    this.every(15, 'copies', () => this.copies());
    this.every(60, 'reminders', () => this.system((call) => call('sys.notifications_plan')));
    this.every(600, 'subscriptions', () => this.system((call) => call('sys.subscriptions_advance')));
    this.every(600, 'repeating bills', () => this.system((call) => call('sys.expenses_repeat')));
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
      if (!notice) break;
      if (notice.channel === 'whatsapp') {
        const sent = await this.d.messages.whatsapp(notice.tenantId, notice.to, notice.kind as PatientMessage, whatsappValues(notice));
        await this.system((call) => call('sys.notification_done', notice.id, sent.ok, sent.ok ? null : sent.error, !sent.ok && !!sent.final));
      } else {
        const sent = await this.d.messages.mail(notice.tenantId, appointmentMail(notice, this.d.appUrl, token));
        await this.system((call) => call('sys.notification_done', notice.id, sent));
      }
    }
    while (!this.stopped) {
      const notice = await this.system((call) => call<OwnerNotice | null>('sys.owner_mail_claim'));
      if (!notice) return;
      const sent = await this.d.mailer.send(ownerMail(notice, this.d.appUrl));
      await this.system((call) => call('sys.owner_mail_done', notice.id, sent));
    }
  }
  /** The next copy of a clinic's data. One that fails is tried three times. */
  async copies(): Promise<void> {
    const job = await this.system((call) => call<ExportJob | null>('sys.export_claim'));
    if (!job) return;
    try {
      const made = await writeExport(this.d.db, this.d.files, job);
      await this.system((call) => call('sys.export_done', job.id, made.rows, made.size, made.sha256));
    } catch (err) {
      await this.system((call) => call('sys.export_done', job.id, null, null, null));
      throw err;
    }
  }
  async housekeeping(): Promise<void> {
    await this.system((call) => call('sys.housekeeping'));
    // Once a night: a balance that is not the sum of its ledger must never happen (I-10).
    if (new Date().getUTCHours() === 2) {
      const wrong = await this.system((call) => call<number>('sys.stock_check'));
      if (wrong) this.d.logger.error({ job: 'stock check', wrong }, 'Stock balances do not agree with the ledger');
    }
    while (!this.stopped && (await this.system((call) => call<number>('sys.attendance_tidy')))) { /* before the unused files: the pictures go in the same hour */ }
    await this.system(async (call) => {
      const unused = await call<{ tenantId: string; id: string }[]>('sys.unused_files_take', 200);
      // Inside the transaction: if a file cannot be removed, it is not forgotten either.
      for (const f of unused) await this.d.files.remove(f.tenantId, f.id);
    });
    await this.system(async (call) => {
      for (const f of await call<{ tenantId: string; id: string }[]>('sys.exports_expire', 100)) await this.d.files.remove(f.tenantId, f.id);
    });
    while (!this.stopped && (await this.system((call) => call<boolean>('sys.demo_clinic_expire')))) { /* one clinic at a time */ }
    let gone = true;
    while (gone && !this.stopped) {
      gone = await this.system(async (call) => {
        const clinic = await call<{ tenantId: string; keep: string | null } | null>('sys.deleted_files_take');
        if (clinic) await this.d.files.removeAll(clinic.tenantId, clinic.keep);
        return clinic !== null;
      });
    }
  }

  private system = <T>(work: (call: Call<'sys'>) => Promise<T>) => this.d.db.system({ requestId: 'worker' }, work);
  private every(seconds: number, name: string, job: () => Promise<unknown>): void {
    let failing = false, told = 0;
    /** For the operations page: at once when it breaks or recovers, otherwise once a minute. */
    const tell = async (error: string | null) => {
      if (error === null && !failing && Date.now() - told < 60_000) return;
      told = Date.now();
      await this.system((call) => call('sys.job_ran', name, error)).catch(() => undefined);
    };
    const run = async () => {
      try {
        await job();
        await tell(null);
        failing = false;
      } catch (err) {
        // Once per breakdown, and only the kind of failure: a message can hold personal data (P-1).
        if (!failing) this.d.logger.error({ job: name, code: (err as { code?: string }).code }, 'Background job failed');
        failing = true;
        await tell((err as { code?: string }).code ?? 'error');
      }
      if (!this.stopped) next();
    };
    const next = () => this.timers.set(name, setTimeout(() => this.running.set(name, run()), seconds * 1000));
    next();
  }
}
