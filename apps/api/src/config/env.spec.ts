import { loadEnv } from './env';

const key = Buffer.alloc(32, 1).toString('base64');
const production = {
  NODE_ENV: 'production', DATABASE_URL: 'postgresql://rivecore_app:x@db:5432/rivecore', CORS_ORIGINS: 'https://app.example.com', APP_URL: 'https://app.example.com/', JWT_PRIVATE_KEY: 'k', JWT_PUBLIC_KEY: 'k',
  SMTP_URL: 'smtps://mail.example.com', MAIL_FROM: 'a@example.com', DATA_ENCRYPTION_KEY: key,
};
it('starts in production only with safe settings', () => {
  expect(loadEnv(production)).toMatchObject({ APP_URL: 'https://app.example.com', PLATFORM_TWO_STEP: 'on' });
  expect(() => loadEnv({ ...production, PLATFORM_TWO_STEP: 'off' })).toThrow('PLATFORM_TWO_STEP');
  expect(() => loadEnv({ ...production, PASSWORD_BREACH_CHECK: 'off' })).toThrow('PASSWORD_BREACH_CHECK');
  expect(() => loadEnv({ ...production, APP_URL: 'http://app.example.com' })).toThrow('APP_URL');
  expect(() => loadEnv({ ...production, CORS_ORIGINS: 'https://app.example.com,http://evil.example.com' })).toThrow('CORS_ORIGINS');
  expect(() => loadEnv({ ...production, DATABASE_URL: 'postgresql://rivecore_owner:x@db/rivecore' })).toThrow('DATABASE_URL');
  expect(loadEnv(production).SMTP_TLS).toBe('on');
  expect(loadEnv({ ...production, NODE_ENV: 'development', PLATFORM_TWO_STEP: 'off', APP_URL: 'http://localhost:4300' }).PLATFORM_TWO_STEP).toBe('off');
});
