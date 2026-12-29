import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { createTransport } from 'nodemailer';
import type { EmailConfig, EmailProvider, WhatsappConfig, WhatsappProvider } from '@rivecore/contracts';
import type { Mail } from '../mail/mailer';

/**
 * One message, to one service (docs 2.12). `error` is a short code of ours and may be stored; `detail` is what the
 * service said, which can contain an address: only for the person who sends a test (P-1).
 */
export type Outcome = { ok: true } | { ok: false; error: SendError; detail?: string; /** Trying again is pointless. */ final?: boolean };
export type SendError = 'key_refused' | 'sender_refused' | 'refused' | 'too_many' | 'service_down' | 'host_refused' | 'template_refused' | 'bad_number' | 'key_unreadable' | 'not_set_up';

type Fetch = typeof fetch;
const SECONDS = 10;

async function post(fetcher: Fetch, url: string, headers: Record<string, string>, body: BodyInit): Promise<{ status: number; body: Record<string, unknown> }> {
  // No redirects: the key goes to the address that is written here, and nowhere else.
  const res = await fetcher(url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(SECONDS * 1000) });
  const text = (await res.text()).slice(0, 20_000);
  try {
    return { status: res.status, body: JSON.parse(text) as Record<string, unknown> };
  } catch {
    return { status: res.status, body: {} };
  }
}
const failed = (status: number, detail: unknown): Outcome => ({
  ok: false, error: status === 401 ? 'key_refused' : status === 403 ? 'sender_refused' : status === 429 ? 'too_many' : status >= 500 ? 'service_down' : 'refused',
  detail: typeof detail === 'string' && detail ? detail.slice(0, 300) : `HTTP ${status}`,
});
const down = (err: unknown): Outcome => ({ ok: false, error: 'service_down', detail: (err as { code?: string }).code ?? (err as Error).name });
const json = { 'content-type': 'application/json', accept: 'application/json' };
const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
/** "Name <address>". Quotes and line ends in a name cannot change the header. */
const address = (name: string | null, email: string) => (name ? `"${name.replace(/["\\\r\n<>]/g, ' ').trim()}" <${email}>` : email);

export interface EmailAccount { provider: Exclude<EmailProvider, 'platform'>; config: EmailConfig; secret: string | null; clinic: string | null }

/** Opens and clicks are not followed, where the service lets us say so: who reads what about a visit is health data. */
export async function sendEmail({ provider, config: c, secret, clinic }: EmailAccount, { to, subject, text, html }: Mail, production: boolean, fetcher: Fetch = fetch): Promise<Outcome> {
  const key = secret ?? '', email = c.fromEmail ?? '', name = c.fromName ?? clinic, from = address(name, email), reply = c.replyTo;
  try {
    if (provider === 'smtp') return await sendSmtp(c, secret, { from, to, subject, text, html, ...(reply ? { replyTo: reply } : {}) }, production);
    if (provider === 'brevo') {
      const r = await post(fetcher, 'https://api.brevo.com/v3/smtp/email', { ...json, 'api-key': key }, JSON.stringify({
        sender: { email, ...(name ? { name } : {}) }, to: [{ email: to }], subject, textContent: text, htmlContent: html, ...(reply ? { replyTo: { email: reply } } : {}),
      }));
      return r.status < 300 ? { ok: true } : failed(r.status, r.body['message']);
    }
    if (provider === 'sendgrid') {
      const r = await post(fetcher, `https://api.${c.region === 'eu' ? 'eu.' : ''}sendgrid.com/v3/mail/send`, { ...json, authorization: `Bearer ${key}` }, JSON.stringify({
        personalizations: [{ to: [{ email: to }] }], from: { email, ...(name ? { name } : {}) }, subject, ...(reply ? { reply_to: { email: reply } } : {}),
        content: [{ type: 'text/plain', value: text }, { type: 'text/html', value: html }],
        tracking_settings: { click_tracking: { enable: false }, open_tracking: { enable: false } },
      }));
      return r.status < 300 ? { ok: true } : failed(r.status, (r.body['errors'] as { message?: string }[] | undefined)?.[0]?.message);
    }
    if (provider === 'mailgun') {
      const form = new FormData();
      for (const [k, v] of Object.entries({ from, to, subject, text, html, 'o:tracking': 'no', ...(reply ? { 'h:Reply-To': reply } : {}) })) form.set(k, v);
      const r = await post(fetcher, `https://api${c.region === 'eu' ? '.eu' : ''}.mailgun.net/v3/${encodeURIComponent(c.domain ?? '')}/messages`, { authorization: basic('api', key) }, form);
      return r.status < 300 ? { ok: true } : failed(r.status, r.body['message']);
    }
    if (provider === 'postmark') {
      const r = await post(fetcher, 'https://api.postmarkapp.com/email', { ...json, 'x-postmark-server-token': key }, JSON.stringify({
        From: from, To: to, Subject: subject, TextBody: text, HtmlBody: html, TrackOpens: false, TrackLinks: 'None', MessageStream: 'outbound', ...(reply ? { ReplyTo: reply } : {}),
      }));
      return r.status < 300 && !r.body['ErrorCode'] ? { ok: true } : failed(r.status, r.body['Message']);
    }
    const r = await post(fetcher, 'https://api.resend.com/emails', { ...json, authorization: `Bearer ${key}` }, JSON.stringify({ from, to: [to], subject, text, html, ...(reply ? { reply_to: reply } : {}) }));
    return r.status < 300 ? { ok: true } : failed(r.status, r.body['message']);
  } catch (err) {
    return down(err);
  }
}

const inside = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) inside.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 96], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) inside.addSubnet(net, bits, 'ipv6');
/** Not our own network: an address there would let somebody look around behind the firewall. */
export const isPublicAddress = (ip: string) => isIP(ip) !== 0 && !/^::ffff:/i.test(ip) && !inside.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');

async function sendSmtp(c: EmailConfig, secret: string | null, mail: { from: string; to: string; subject: string; text: string; html: string; replyTo?: string }, production: boolean): Promise<Outcome> {
  let host = c.host ?? '';
  if (production) {
    // Connects to the address that was checked, not to what the name says a moment later.
    const all = await lookup(host, { all: true });
    if (!all.length || !all.every((a) => isPublicAddress(a.address))) return { ok: false, error: 'host_refused' };
    host = all[0].address;
  }
  const transport = createTransport({
    host, port: c.port ?? 587, secure: c.port === 465, requireTLS: production && c.port !== 465, ...(c.user ? { auth: { user: c.user, pass: secret ?? '' } } : {}),
    tls: isIP(c.host ?? '') ? {} : { servername: c.host ?? '' }, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: SECONDS * 1000,
  });
  try {
    await transport.sendMail(mail);
    return { ok: true };
  } catch (err) {
    const { code, response } = err as { code?: string; response?: string };
    return { ok: false, error: code === 'EAUTH' ? 'key_refused' : code === 'EENVELOPE' || code === 'EMESSAGE' ? 'refused' : 'service_down', detail: (response ?? code ?? '').slice(0, 300) };
  } finally {
    transport.close();
  }
}

export interface WhatsappAccount { provider: WhatsappProvider; config: WhatsappConfig; secret: string }
/** Meta refuses line ends, tabs and long runs of spaces in the values of a template. */
const plain = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 300) || '-';

/** Sends an approved template: a business may not begin a conversation with free text. `to`: digits, country first. */
export async function sendWhatsapp({ provider, config: c, secret }: WhatsappAccount, to: string, template: { name: string; language: string }, values: string[], fetcher: Fetch = fetch): Promise<Outcome> {
  try {
    if (provider === 'meta') {
      const r = await post(fetcher, `https://graph.facebook.com/v27.0/${encodeURIComponent(c.sender)}/messages`, { ...json, authorization: `Bearer ${secret}` }, JSON.stringify({
        messaging_product: 'whatsapp', recipient_type: 'individual', to: `+${to}`, type: 'template',
        template: { name: template.name, language: { code: template.language }, components: [{ type: 'body', parameters: values.map((v) => ({ type: 'text', text: plain(v) })) }] },
      }));
      if (r.status < 300) return { ok: true };
      const e = r.body['error'] as { code?: number; message?: string } | undefined, code = e?.code ?? 0;
      const other = failed(r.status, e?.message) as Extract<Outcome, { ok: false }>;
      // The codes Meta documents for its errors: the token, the template, the receiver.
      return code === 190 ? { ...other, error: 'key_refused' } : code >= 132_000 && code < 133_000 ? { ...other, error: 'template_refused' }
        : code === 131_026 || code === 131_030 ? { ...other, error: 'bad_number', final: true } : other;
    }
    const body = new URLSearchParams({ To: `whatsapp:+${to}`, ContentSid: template.name, ContentVariables: JSON.stringify(Object.fromEntries(values.map((v, i) => [String(i + 1), plain(v)]))) });
    if (/^MG/i.test(c.sender)) body.set('MessagingServiceSid', c.sender);
    else body.set('From', `whatsapp:${c.sender}`);
    const r = await post(fetcher, `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(c.account ?? '')}/Messages.json`, { authorization: basic(c.user ?? c.account ?? '', secret), accept: 'application/json' }, body);
    if (r.status < 300) return { ok: true };
    const other = failed(r.status, r.body['message']) as Extract<Outcome, { ok: false }>;
    return r.body['code'] === 21_211 ? { ...other, error: 'bad_number', final: true } : other;
  } catch (err) {
    return down(err);
  }
}
