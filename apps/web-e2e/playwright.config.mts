import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { workspaceRoot } from '@nx/devkit';

const isCI = !!process.env['CI'];
// For CI, you may want to set BASE_URL to the deployed application.
const baseURL = process.env['BASE_URL'] || 'http://localhost:4300';

export default defineConfig({
  ...nxE2EPreset(import.meta.dirname, { testDir: './src' }),
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    baseURL,
    // Set for a trial installation with a certificate of its own (docs 11.1).
    ignoreHTTPSErrors: !!process.env['OWN_CERTIFICATE'],
    // No colour transitions, or the contrast check may measure a button halfway through one.
    contextOptions: { reducedMotion: 'reduce' },
    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',
  },
  // The machines of GitHub are slow the first time a page is opened.
  ...(isCI ? { timeout: 60_000, expect: { timeout: 15_000 } } : {}),
  // On GitHub each failure is also shown on the page of the run, with its test and line.
  ...(isCI ? { reporter: [['list'], ['github']] as [string][] } : {}),
  globalTeardown: './src/clean-up.ts',
  // Needs the database and Mailpit: npm run db:up && npm run db:migrate
  // The options after the project keep Nx from starting the servers itself, which fails when `npm run dev` is open.
  // With BASE_URL the servers are yours: a second API on the same database would take jobs and events away from the first.
  webServer: process.env['BASE_URL'] ? undefined : [
    // The development server: the component gallery only exists there.
    { command: 'npx nx serve web --configuration=e2e', url: 'http://localhost:4300' },
    { command: 'npx nx serve api --output-style=stream', url: 'http://localhost:3100/health' },
  ].map((server) => ({ ...server, reuseExistingServer: !isCI, cwd: workspaceRoot, env: { PLATFORM_TWO_STEP: 'on' }, timeout: 240_000 })),
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-chrome', use: { ...devices['Pixel 7'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
