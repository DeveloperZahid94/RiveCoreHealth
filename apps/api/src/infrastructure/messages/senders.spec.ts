import type { EmailConfig, WhatsappConfig } from '@rivecore/contracts';
import { type EmailAccount, isPublicAddress, sendEmail, sendWhatsapp } from './senders';

const mail = { to: 'maria@example.test', subject: 'Your appointment is booked', text: 'Monday', html: '<p>Monday</p>' };
const config: EmailConfig = { fromName: 'Smile "Dental"', fromEmail: 'hello@smile.test', replyTo: 'desk@smile.test', region: 'us', domain: 'mg.smile.test', host: null, port: null, user: null };
const account = (provider: EmailAccount['provider'], more: Partial<EmailConfig> = {}): EmailAccount => ({ provider, config: { ...config, ...more }, secret: 'the-secret-key', clinic: 'Smile' });

/** Answers like the service and remembers the one request. */
function service(status: number, answer: unknown = {}) {
  const asked: { url: string; headers: Record<string, string>; body: unknown; redirect?: string }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    asked.push({ url, headers: init.headers as Record<string, string>, body: typeof init.body === 'string' ? JSON.parse(init.body) : Object.fromEntries((init.body as FormData).entries()), redirect: init.redirect });
    return new Response(JSON.stringify(answer), { status });
  }) as unknown as typeof fetch;
  return { asked, fetcher };
}

it.each([
  ['brevo', 201, 'https://api.brevo.com/v3/smtp/email', 'api-key', { sender: { email: 'hello@smile.test', name: 'Smile "Dental"' }, to: [{ email: mail.to }], textContent: 'Monday', replyTo: { email: 'desk@smile.test' } }],
  ['sendgrid', 202, 'https://api.sendgrid.com/v3/mail/send', 'authorization', { personalizations: [{ to: [{ email: mail.to }] }], tracking_settings: { click_tracking: { enable: false } } }],
  ['mailgun', 200, 'https://api.mailgun.net/v3/mg.smile.test/messages', 'authorization', { from: '"Smile  Dental" <hello@smile.test>', 'o:tracking': 'no', 'h:Reply-To': 'desk@smile.test' }],
  ['postmark', 200, 'https://api.postmarkapp.com/email', 'x-postmark-server-token', { To: mail.to, TrackOpens: false, TrackLinks: 'None' }],
  ['resend', 200, 'https://api.resend.com/emails', 'authorization', { to: [mail.to], reply_to: 'desk@smile.test' }],
] as const)('speaks the language of %s', async (provider, status, url, header, body) => {
  const s = service(status);
  expect(await sendEmail(account(provider), mail, true, s.fetcher)).toEqual({ ok: true });
  expect(s.asked[0]).toMatchObject({ url, body, redirect: 'error' });
  const sent = s.asked[0].headers[header];
  expect(provider === 'mailgun' ? atob(sent.slice(6)) : sent).toContain('the-secret-key');
});

it('uses the European address where the account is there', async () => {
  const s = service(200);
  await sendEmail(account('mailgun', { region: 'eu' }), mail, true, s.fetcher);
  await sendEmail(account('sendgrid', { region: 'eu' }), mail, true, s.fetcher);
  expect(s.asked.map((a) => new URL(a.url).host)).toEqual(['api.eu.mailgun.net', 'api.eu.sendgrid.com']);
});

it('says what went wrong in a word of ours, and keeps the words of the service apart', async () => {
  expect(await sendEmail(account('brevo'), mail, true, service(401, { message: 'Key not found' }).fetcher)).toEqual({ ok: false, error: 'key_refused', detail: 'Key not found' });
  expect(await sendEmail(account('resend'), mail, true, service(403, { message: 'The domain is not verified' }).fetcher)).toMatchObject({ error: 'sender_refused' });
  expect(await sendEmail(account('postmark'), mail, true, service(429).fetcher)).toMatchObject({ error: 'too_many', detail: 'HTTP 429' });
  expect(await sendEmail(account('postmark'), mail, true, service(200, { ErrorCode: 406, Message: 'Inactive' }).fetcher)).toMatchObject({ ok: false, error: 'refused' });
  expect(await sendEmail(account('brevo'), mail, true, () => Promise.reject(new TypeError('fetch failed')))).toMatchObject({ error: 'service_down' });
});

it('does not reach into our own network with a mail server of a clinic', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', 'nonsense']) expect(isPublicAddress(ip), ip).toBe(false);
  for (const ip of ['1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) expect(isPublicAddress(ip), ip).toBe(true);
  expect(await sendEmail(account('smtp', { host: '127.0.0.1', port: 25 }), mail, true)).toEqual({ ok: false, error: 'host_refused' });
});

const whatsapp = (sender: string, more: Partial<WhatsappConfig> = {}): WhatsappConfig => ({ country: '91', sender, account: `AC${'0'.repeat(32)}`, user: null, templates: {}, ...more });
const values = ['Smile, Main', 'Monday,\n4 January   2027', '+91 1'];

it('sends an approved template through Meta', async () => {
  const s = service(200, { messages: [{ id: 'wamid.1' }] });
  expect(await sendWhatsapp({ provider: 'meta', config: whatsapp('123456789'), secret: 'token' }, '919876543210', { name: 'visit_booked', language: 'en' }, values, s.fetcher)).toEqual({ ok: true });
  expect(s.asked[0]).toMatchObject({ url: 'https://graph.facebook.com/v27.0/123456789/messages', headers: { authorization: 'Bearer token' }, body: { messaging_product: 'whatsapp', to: '+919876543210', template: {
    name: 'visit_booked', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Smile, Main' }, { type: 'text', text: 'Monday, 4 January 2027' }, { type: 'text', text: '+91 1' }] }] } } });
  const refused = (code: number) => sendWhatsapp({ provider: 'meta', config: whatsapp('1'), secret: 't' }, '919876543210', { name: 'x', language: 'en' }, values, service(400, { error: { code, message: 'No' } }).fetcher);
  expect(await refused(190)).toMatchObject({ error: 'key_refused' });
  expect(await refused(132_001)).toMatchObject({ error: 'template_refused' });
  expect(await refused(131_026)).toMatchObject({ error: 'bad_number', final: true });
});

it('sends an approved template through Twilio', async () => {
  const s = service(201, { sid: 'SM1' }), template = { name: `HX${'a'.repeat(32)}`, language: '' };
  await sendWhatsapp({ provider: 'twilio', config: whatsapp('+15550001111'), secret: 'token' }, '919876543210', template, values, s.fetcher);
  await sendWhatsapp({ provider: 'twilio', config: whatsapp(`MG${'b'.repeat(32)}`), secret: 'token' }, '919876543210', template, values, s.fetcher);
  expect(s.asked[0]).toMatchObject({ url: `https://api.twilio.com/2010-04-01/Accounts/AC${'0'.repeat(32)}/Messages.json`, body: { To: 'whatsapp:+919876543210', From: 'whatsapp:+15550001111', ContentSid: template.name, ContentVariables: '{"1":"Smile, Main","2":"Monday, 4 January 2027","3":"+91 1"}' } });
  expect(s.asked[1].body).toMatchObject({ MessagingServiceSid: `MG${'b'.repeat(32)}` });
  expect(s.asked[1].body).not.toHaveProperty('From');
});
