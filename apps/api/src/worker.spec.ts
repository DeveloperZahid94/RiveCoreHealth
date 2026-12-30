import { randomBytes } from 'node:crypto';
import type { Response } from 'express';
import { pino } from 'pino';
import { hashToken, SecretBox } from './common/security/secrets';
import type { Database } from './infrastructure/database/db';
import type { FileStore } from './infrastructure/files/file-store';
import { LiveUpdates } from './infrastructure/live/live-updates';
import { appointmentMail, type AppointmentNotice, type Mail, passwordResetMail } from './infrastructure/mail/mailer';
import { RetryingMailer } from './infrastructure/mail/retrying-mailer';
import { ClinicMessenger } from './infrastructure/messages/clinic-messenger';
import { Worker } from './worker';

const notice: AppointmentNotice = { id: 'n1', tenantId: 't1', channel: 'email', to: 'maria@example.test', kind: 'reminder', clinic: 'Alpha', branch: 'Main', phone: '+1 555', portal: null, confirm: true, times: [{ day: '2027-01-04', time: '09:00' }] };

/** A database that answers from the given functions and remembers what was asked. */
function setup(answers: Record<string, (...args: never[]) => unknown>, delivered = true, fetcher: typeof fetch = () => Promise.reject(new Error('offline'))) {
  const asked: unknown[][] = [], mails: Mail[] = [], removed: string[] = [], log: string[] = [];
  const db = { system: (_m: unknown, work: (call: unknown) => unknown) => Promise.resolve(work(async (fn: string, ...args: never[]) => { asked.push([fn, ...args]); return answers[fn]?.(...args) ?? null; })) } as unknown as Database;
  const box = new SecretBox(randomBytes(32)), logger = pino({}, { write: (l) => void log.push(l) });
  const mailer = new RetryingMailer({ send: async (m) => { mails.push(m); return delivered; } }, db, box);
  const messages = new ClinicMessenger({ db, box, mailer, logger, production: true, fetcher });
  const live = new LiveUpdates();
  const files = { remove: async (t: string, id: string) => void removed.push(`${t}/${id}`), removeAll: async (t: string, keep: string | null) => void removed.push(`${t}/* but ${keep}`) } as FileStore;
  const worker = new Worker({ db, mailer, messages, files, backupsDir: 'unused', live, appUrl: 'https://app.test', logger });
  return { asked, mails, removed, log, live, mailer, worker, box };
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

it('tells our team that a clinic wrote, but not what', async () => {
  let left = 1;
  const t = setup({ 'sys.ticket_mail_claim': () => (left-- ? { id: 'k1', number: 7, clinic: 'Alpha', urgent: true, to: ['a@team.test', 'b@team.test'] } : null) });
  await t.worker.mail();
  expect(t.mails.map((m) => m.to)).toEqual(['a@team.test', 'b@team.test']);
  expect(t.mails[0]).toMatchObject({ subject: 'Urgent: request T-7 from Alpha', text: expect.stringContaining('https://app.test/platform/tickets/k1') });
  expect(t.asked).toContainEqual(['sys.ticket_mail_done', 'k1']);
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

describe('a clinic with its own services', () => {
  const brevo = (box: SecretBox) => ({ provider: 'brevo', config: { fromEmail: 'hello@alpha.test', region: 'us' }, sealed: box.encrypt('brevo-key', 't1:email') });

  it('uses them, and falls back on the mail server of the platform when they refuse', async () => {
    let left = 2, status = 201;
    const urls: string[] = [];
    const t = setup({ 'sys.notification_claim': () => (left-- > 0 ? notice : null), 'sys.channel_get': () => brevo(t.box) }, true, (async (url: string) => { urls.push(url); const r = new Response('{"message":"for maria@example.test"}', { status }); status = 401; return r; }) as unknown as typeof fetch);
    await t.worker.mail();
    expect(urls).toHaveLength(2);
    expect(t.mails).toHaveLength(1); // only the refused one
    expect(t.asked.filter(([fn]) => fn === 'sys.channel_result')).toEqual([['sys.channel_result', 't1', 'email', null], ['sys.channel_result', 't1', 'email', 'key_refused']]);
    expect(t.asked.filter(([fn]) => fn === 'sys.notification_done').map((a) => a[2])).toEqual([true, true]);
    expect(t.log.join()).toContain('key_refused');
    expect(t.log.join()).not.toMatch(/maria|brevo-key/);
  });

  it('cannot use a key that was sealed for another clinic', async () => {
    let left = 1;
    const t = setup({ 'sys.notification_claim': () => (left-- > 0 ? { ...notice, tenantId: 't2' } : null), 'sys.channel_get': () => brevo(t.box) });
    await t.worker.mail();
    expect(t.asked).toContainEqual(['sys.channel_result', 't2', 'email', 'key_unreadable']);
    expect(t.mails).toHaveLength(1);
  });

  it('writes by WhatsApp with where, when and the number to call, and gives up on a number that is none', async () => {
    const due = [{ ...notice, channel: 'whatsapp', to: '98765 43210' }, { ...notice, id: 'n2', channel: 'whatsapp', to: 'none' }], bodies: string[] = [];
    const t = setup({
      'sys.notification_claim': () => due.shift() ?? null,
      'sys.channel_get': () => ({ provider: 'meta', config: { country: '91', sender: '12345', templates: { reminder: { name: 'visit_reminder', language: 'en' } } }, sealed: t.box.encrypt('token', 't1:whatsapp') }),
    }, true, (async (_url: string, init: RequestInit) => { bodies.push(String(init.body)); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch);
    await t.worker.mail();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatch(/\+919876543210.*visit_reminder.*Alpha, Main.*Monday, 4 January 2027, 09:00.*\+1 555/);
    expect(t.mails).toEqual([]);
    expect(t.asked).toContainEqual(['sys.notification_done', 'n1', true, null, false]);
    expect(t.asked).toContainEqual(['sys.notification_done', 'n2', false, 'bad_number', true]);
  });
});
