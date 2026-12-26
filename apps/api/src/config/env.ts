import { z } from 'zod';

const pem = z.string().min(1).transform((s) => s.replace(/\\n/g, '\n'));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  DATABASE_URL: z.url(),
  CORS_ORIGINS: z.string().min(1).transform((s) => s.split(',').map((o) => o.trim()).filter(Boolean)),
  JWT_PRIVATE_KEY: pem,
  JWT_PUBLIC_KEY: pem,
  /** Number of reverse proxies in front of the API, for correct client IPs. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  /** Increasing release number; 0 in development. */
  BUILD_NUMBER: z.coerce.number().int().min(0).default(0),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});
export type Env = z.infer<typeof envSchema>;

/** Validates configuration at startup. Never prints secret values. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Hosting dashboards store an empty optional setting as "": treat that as not set.
  const parsed = envSchema.safeParse(Object.fromEntries(Object.entries(source).filter(([, v]) => v !== '')));
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n')}`);
  }
  return parsed.data;
}
