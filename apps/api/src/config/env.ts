import { z } from 'zod';

const pem = z.string().min(1).transform((s) => s.replace(/\\n/g, '\n'));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  DATABASE_URL: z.url(),
  CORS_ORIGINS: z.string().min(1).transform((s) => s.split(',').map((o) => o.trim()).filter(Boolean)),
  JWT_PRIVATE_KEY: pem,
  JWT_PUBLIC_KEY: pem,
  /** Where the web app is reached; links in emails start with it. */
  APP_URL: z.url().transform((s) => s.replace(/\/$/, '')),
  SMTP_URL: z.string().regex(/^smtps?:\/\//),
  /** In production mail leaves only over an encrypted connection. Off only for a mail server on the same machine. */
  SMTP_TLS: z.enum(['on', 'off']).default('on'),
  MAIL_FROM: z.string().min(3),
  /** 32 random bytes, base64. Encrypts two-step secrets. Losing it means everyone sets up two-step sign-in again. */
  DATA_ENCRYPTION_KEY: z.string().transform((s) => Buffer.from(s, 'base64')).refine((b) => b.length === 32, 'must be 32 bytes in base64'),
  /** Checks new passwords against Have I Been Pwned (sends 5 characters of a hash). Default: on in production. */
  PASSWORD_BREACH_CHECK: z.enum(['on', 'off']).optional(),
  /** Two-step sign-in for the platform team. On unless switched off on purpose. */
  PLATFORM_TWO_STEP: z.enum(['on', 'off']).default('on'),
  /** Folder for uploaded files. Holds patient documents: private, encrypted and backed up in production. */
  FILES_DIR: z.string().min(1).default('var/files'),
  /** Folder that gets the backup of a clinic before it is deleted. Nothing removes it from there: same care as FILES_DIR. */
  BACKUPS_DIR: z.string().min(1).default('var/backups/clinics'),
  /** Number of reverse proxies in front of the API, for correct client IPs. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  /** Increasing release number; 0 in development. */
  BUILD_NUMBER: z.coerce.number().int().min(0).default(0),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});
export type Env = z.infer<typeof envSchema>;

/** What is handy on a developer's computer and wrong with real patients: production does not start with it. */
const production = envSchema.superRefine((e, ctx) => {
  if (e.NODE_ENV !== 'production') return;
  const wrong = (name: keyof Env, message: string) => ctx.addIssue({ code: 'custom', path: [name], message });
  if (e.PLATFORM_TWO_STEP === 'off') wrong('PLATFORM_TWO_STEP', 'must be on in production');
  if (e.PASSWORD_BREACH_CHECK === 'off') wrong('PASSWORD_BREACH_CHECK', 'must be on in production');
  if (!e.APP_URL.startsWith('https://')) wrong('APP_URL', 'must be https in production');
  if (e.CORS_ORIGINS.some((o) => !o.startsWith('https://'))) wrong('CORS_ORIGINS', 'must be https in production');
  if (new URL(e.DATABASE_URL).username !== 'rivecore_app') wrong('DATABASE_URL', 'must sign in as rivecore_app, which can only call functions');
});

/** Validates configuration at startup. Never prints secret values. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Hosting dashboards store an empty optional setting as "": treat that as not set.
  const parsed = production.safeParse(Object.fromEntries(Object.entries(source).filter(([, v]) => v !== '')));
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n')}`);
  }
  return parsed.data;
}
