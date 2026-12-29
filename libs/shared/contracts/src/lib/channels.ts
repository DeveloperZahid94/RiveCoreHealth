import { z } from 'zod';
import { optionalEmail, optionalText } from './clinic';
import { EMAIL_PROVIDERS, PATIENT_MESSAGES, WHATSAPP_PROVIDERS } from './codes';

/** Email and WhatsApp service of one clinic, set by the Super Admin (docs 2.12). */

const secret = z.string().trim().min(4).max(4000).nullable().default(null);
const version = z.number().int().positive().nullable();
const host = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;

export const emailConfigSchema = z.object({
  fromName: optionalText(80), fromEmail: optionalEmail, replyTo: optionalEmail,
  /** Mailgun and SendGrid keep the accounts of Europe apart. */
  region: z.enum(['us', 'eu']).default('us'),
  /** Mailgun: the sending domain. */
  domain: optionalText(253),
  host: optionalText(253), port: z.number().int().min(1).max(65535).nullable().default(null), user: optionalText(254),
});
export type EmailConfig = z.infer<typeof emailConfigSchema>;
export const emailChannelSchema = emailConfigSchema.extend({ version, provider: z.enum(EMAIL_PROVIDERS), enabled: z.boolean(), signInCodes: z.boolean(), /** null: the saved one stays. */ secret }).superRefine((c, ctx) => {
  const need = (path: string, ok: boolean, message: string) => { if (!ok) ctx.addIssue({ code: 'custom', path: [path], message }); };
  if (c.provider !== 'platform') need('fromEmail', !!c.fromEmail, 'Enter the address the emails come from');
  if (c.provider === 'mailgun') need('domain', host.test(c.domain ?? ''), 'Enter the sending domain, such as mail.example.com');
  if (c.provider === 'smtp') {
    need('host', host.test(c.host ?? ''), 'Enter the server, such as smtp.example.com');
    need('port', !!c.port, 'Enter the port, usually 587');
  }
});
export type EmailChannelInput = z.input<typeof emailChannelSchema>;

const template = z.object({ name: z.string().trim().min(1).max(512), language: z.string().trim().max(10).default('') });
export const whatsappConfigSchema = z.object({
  /** For numbers written without a country, such as "91". */
  country: z.string().regex(/^[1-9]\d{0,3}$/, 'Digits only, such as 91'),
  /** Meta: the phone number ID. Twilio: the number, or a messaging service. */
  sender: z.string().trim().min(5).max(40),
  /** Twilio: the account, and the API key if the secret is not the account's own token. */
  account: optionalText(40), user: optionalText(40),
  /** The approved template of each message. A message without one is not sent. */
  templates: z.partialRecord(z.enum(PATIENT_MESSAGES), template),
});
export type WhatsappConfig = z.infer<typeof whatsappConfigSchema>;
export const whatsappChannelSchema = whatsappConfigSchema.extend({ version, provider: z.enum(WHATSAPP_PROVIDERS), enabled: z.boolean(), secret }).superRefine((c, ctx) => {
  const need = (path: (string | number)[], ok: boolean, message: string) => { if (!ok) ctx.addIssue({ code: 'custom', path, message }); };
  const meta = c.provider === 'meta';
  need(['sender'], (meta ? /^\d{5,20}$/ : /^(\+[1-9]\d{7,14}|MG[0-9a-f]{32})$/i).test(c.sender), meta ? 'The phone number ID has digits only. It is not the phone number.' : 'Enter the number with +, or a messaging service that starts with MG');
  if (!meta) {
    need(['account'], /^AC[0-9a-f]{32}$/i.test(c.account ?? ''), 'The account SID starts with AC');
    need(['user'], !c.user || /^SK[0-9a-f]{32}$/i.test(c.user), 'The API key SID starts with SK');
  }
  for (const [kind, t] of Object.entries(c.templates)) {
    need([kind], (meta ? /^[a-z0-9_]+$/ : /^HX[0-9a-f]{32}$/i).test(t.name), meta ? 'Small letters, digits and _ only' : 'The content SID starts with HX');
    if (meta) need([kind], /^[a-z]{2,3}(_[A-Z]{2})?$/.test(t.language), 'Enter the language of the template, such as en or en_US');
  }
  if (c.enabled) need(['templates'], Object.keys(c.templates).length > 0, 'Enter at least one template, or leave WhatsApp off');
});
export type WhatsappChannelInput = z.input<typeof whatsappChannelSchema>;

const state = {
  /** null: not set up yet. */
  version: z.number().int().nullable(), enabled: z.boolean(),
  /** Whether a key is saved, and its last characters if it is long enough to show them. */
  saved: z.boolean(),
  hint: z.string().nullable(),
  sentAt: z.string().nullable(), failedAt: z.string().nullable(), error: z.string().nullable(), sent: z.number().int(), failed: z.number().int(),
};
export const channelsSchema = z.object({
  email: z.object({ ...state, provider: z.enum(EMAIL_PROVIDERS), signInCodes: z.boolean(), config: emailConfigSchema.partial() }),
  whatsapp: z.object({ ...state, provider: z.enum(WHATSAPP_PROVIDERS), config: whatsappConfigSchema.partial() }),
});
export type Channels = z.infer<typeof channelsSchema>;

export const channelTestSchema = z.object({ to: z.string().trim().min(5).max(254), /** WhatsApp: which template. */ kind: z.enum(PATIENT_MESSAGES).default('booked') });
/** `detail`: what the service answered, in its own words. */
export interface ChannelTest { sent: boolean; error?: string; detail?: string }
