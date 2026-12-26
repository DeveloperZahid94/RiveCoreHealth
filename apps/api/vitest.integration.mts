import { defineConfig } from 'vitest/config';

/** API tests against the real database: npm run test:api (needs db:up and db:migrate). */
export default defineConfig({
  root: import.meta.dirname,
  resolve: { tsconfigPaths: true },
  test: { name: 'api-integration', globals: true, environment: 'node', include: ['src/**/*.int.ts'], fileParallelism: false },
});
