import { randomBytes } from 'node:crypto';
import type { Response } from 'express';
import { pino } from 'pino';
import { hashToken, SecretBox } from './common/security/secrets';
import type { Database } from './infrastructure/database/db';
import type { FileStore } from './infrastructure/files/file-store';
import { LiveUpdates } from './infrastructure/live/live-updates';
import { appointmentMail, type AppointmentNotice, type Mail, passwordResetMail } from './infrastructure/mail/mailer';
import { RetryingMailer } from './infrastructure/mail/retrying-mailer';
import { Worker } from './worker';

const notice: AppointmentNotice = { id: 'n1', to: 'maria@example.test', kind: 'reminder', clinic: 'Alpha', branch: 'Main', phone: '+1 555', portal: null, confirm: true, times: [{ day: '2027-01-04', time: '09:00' }] };

/** A database that answers from the given functions and remembers what was asked. */
function setup(answers: Record<string, (...args: never[]) => unknown>, delivered = true) {
  const asked: unknown[][] = [], mails: Mail[] = [], removed: string[] = [], log: string[] = [];
  const db = { system: (_m: unknown, work: (call: unknown) => unknown) => Promise.resolve(work(async (fn: string, ...args: never[]) => { asked.push([fn, ...args]); return answers[fn]?.(...args) ?? null; })) } as unknown as Database;
  const mailer = new RetryingMailer({ send: async (m) => { mails.push(m); return delivered; } }, db, new SecretBox(randomBytes(32)));
  const live = new LiveUpdates();
  const files = { remove: async (t: string, id: string) => void removed.push(`${t}/${id}`), removeAll: async (t: string, keep: string | null) => void removed.push(`${t}/* but ${keep}`) } as FileStore;
  const worker = new Worker({ db, mailer, files, live, appUrl: 'https://app.test', logger: pino({}, { write: (l) => void log.push(l) }) });
  return { asked, mails, removed, log, live, mailer, worker };
}

it('writes the email that is due, with a link only its reader knows', async () => {
  let left = 1;
  const t = setup({ 'sys.notification_claim': () => (left-- ? notice : null) });
  await t.worker.mail();
  const token = /visit#([\w-]+)/.exec(t.mails[0].text)?.[1] as string;
  const claim = t.asked.find(([fn]) => fn === 'sys.notification_claim') as [string, Buffer];
  expect(claim[1].equals(hashToken(token))).toBe(true);
  expect(t.asked).toContainEqual(['sys.notification_done', 'n1', true]);
  expect(t.mails[0].text).toContain('Monday, 4 January 2027 at 09:00'.replace(' at', ','));
});

it('says who can see it and how to stop it, never what for', () => {
  const recall = appointmentMail({ ...notice, kind: 'recall', portal: 'alpha', confirm: false }, 'https://app.test', 'secret');
  expect(recall.text).toContain('https://app.test/c/alpha/book');
  expect(recall.text).toContain('https://app.test/stop-emails#secret');
  expect(appointmentMail({ ...notice, kind: 'requested', portal: 'alpha', confirm: false }, 'https://app.test', 'secret').text).toMatch(/will answer by email[^]*c\/alpha\/visits/);
  expect(appointmentMail({ ...notice, kind: 'cancelled', portal: 'alpha', confirm: false }, 'https://app.test', 'secret').text).not.toContain('/c/alpha');
});

it('keeps an account email that failed, unreadable in the database, and sends it later', async () => {
  let kept: { id: string; sealed: string } | null = null;
  const answers = { 'sys.mail_retry_add': (id: string, sealed: string) => void (kept = { id, sealed }), 'sys.mail_retry_claim': () => { const k = kept; kept = null; return k; } };
  const t = setup(answers, false);
  expect(await t.mailer.send(passwordResetMail('a@example.test', 'Ann', 'https://app.test/set-password#secret'))).toBe(false);
  expect(t.asked[0].at(-1)).toBe(30);
  expect(JSON.stringify(t.asked)).not.toMatch(/secret|example\.test/);
  await t.mailer.retry();
  expect(t.mails).toHaveLength(2);
  expect(t.mails[1]).toEqual(t.mails[0]);
  expect(t.asked.some(([fn]) => fn === 'sys.mail_retry_sent')).toBe(false); // it failed again
});

it('gives up on an email that can no longer be read', async () => {
  let left = 1;
  const t = setup({ 'sys.mail_retry_claim': () => (left-- ? { id: 'm1', sealed: 'v1.nonsense' } : null) });
  await t.mailer.retry();
  expect(t.mails).toEqual([]);
  expect(t.asked).toContainEqual(['sys.mail_retry_sent', 'm1']);
});

it('tells only the screens of that clinic and branch, once per kind of event', async () => {
  const event = { tenantId: 'a', branchId: 'b1', event: 'queue.changed', payload: {} };
  const t = setup({ 'sys.outbox_take': () => [event, event, { ...event, branchId: null, event: 'schedule.changed' }, { ...event, tenantId: 'other' }] });
  const screen = (tenant: string, branch: string) => {
    const got: string[] = [];
    t.live.open({ writeHead: () => undefined, write: (s: string) => got.push(s), on: () => undefined, end: () => undefined } as unknown as Response, tenant, branch, 'session', async () => true);
    return () => got.filter((s) => s.startsWith('data:')).map((s) => s.slice(6).trim());
  };
  vi.useFakeTimers();
  const mine = screen('a', 'b1'), next = screen('a', 'b2'), other = screen('x', 'b1');
  await t.worker.events();
  vi.clearAllTimers();
  vi.useRealTimers();
  expect([mine(), next(), other()]).toEqual([['queue.changed', 'schedule.changed'], ['schedule.changed'], []]);
});

it('keeps eight live streams for one sign-in', () => {
  vi.useFakeTimers();
  const live = new LiveUpdates(), ended: number[] = [];
  const open = (n: number, session: string) => live.open({ writeHead: () => undefined, write: () => true, on: () => undefined, end: () => ended.push(n) } as unknown as Response, 'a', 'b1', session, async () => true);
  for (let n = 1; n <= 8; n++) open(n, 'one');
  open(9, 'two');
  expect(ended).toEqual([]);
  open(10, 'one');
  expect(ended).toEqual([1]);
  vi.clearAllTimers();
  vi.useRealTimers();
});

it('removes the files nobody used', async () => {
  let clinics = 1;
  const t = setup({ 'sys.unused_files_take': () => [{ tenantId: 't', id: 'f' }], 'sys.exports_expire': () => [{ tenantId: 't', id: 'copy' }], 'sys.deleted_files_take': () => (clinics-- ? { tenantId: 'gone', keep: 'backup' } : null) });
  await t.worker.housekeeping();
  expect(t.removed).toEqual(['t/f', 't/copy', 'gone/* but backup']);
});

it('goes on after a job failed, and logs that without personal data', async () => {
  vi.useFakeTimers();
  let tries = 0;
  const t = setup({ 'sys.outbox_take': () => { if (++tries < 3) throw Object.assign(new Error('Maria Lopez'), { code: '57P01' }); return []; } });
  t.worker.start();
  await vi.advanceTimersByTimeAsync(5000);
  const stopped = t.worker.stop();
  vi.useRealTimers();
  await stopped;
  expect(tries).toBeGreaterThan(2);
  expect(t.log).toHaveLength(1);
  expect(t.log[0]).toContain('57P01');
  expect(t.log[0]).not.toContain('Maria');
});

it.each([
  [{ kind: 'booked' as const, confirm: false, times: [...(notice.times ?? []), { day: '2027-01-11', time: '09:00' }] }, 'Your appointments are booked', 'Monday, 11 January 2027'],
  [{ kind: 'cancelled' as const, confirm: false }, 'Your appointment is cancelled', 'For a new appointment, please call +1 555.'],
  [{ kind: 'moved' as const, confirm: false, phone: null }, 'Your appointment has a new time', 'If you cannot come, please call the clinic.'],
  [{ kind: 'stock' as const, confirm: false, times: undefined, low: 3, expiring: 1, expired: 0 }, 'Stock that needs attention', '3 items to order again'],
  [{ kind: 'day_sheet' as const, confirm: false, name: 'Dana', count: 1 }, 'Your appointments today', 'You have 1 appointment today'],
])('says what changed: %o', (change, subject, text) => {
  const mail = appointmentMail({ ...notice, ...change }, 'https://app.test', 'token');
  expect(mail.subject).toBe(subject);
  expect(mail.text).toContain(text);
  expect(mail.html).not.toContain('visit#');
});
