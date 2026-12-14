import { defineConfig, type PlaywrightTestOptions } from '@playwright/test';
import { readHttpCredentials } from './support/auth-file.mjs';

// The a11y harness (spec 9d-1): axe over the storefront and the admin, Chromium only, three viewports × light / dark.
// BASE_URL / ADMIN_URL: the storefront and admin (default: the local dev servers). On staging, STAGING_AUTH_FILE is the
// basic-auth curl config (guide staging-auth-file.md); traces are then off, so the gate's credentials never land in
// a trace file. See e2e/README.md.
const authFile = process.env.STAGING_AUTH_FILE;
const httpCredentials = authFile ? readHttpCredentials(authFile) : undefined;

const VIEWPORTS: Record<string, Partial<PlaywrightTestOptions>> = {
  mobile: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  tablet: { viewport: { width: 768, height: 1024 }, hasTouch: true },
  desktop: { viewport: { width: 1280, height: 800 } },
};

export default defineConfig<{ theme: 'light' | 'dark' }>({
  testDir: './a11y',
  outputDir: './test-results',
  globalSetup: './support/global-setup.ts',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : 4,
  reporter: [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }]],
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:4200',
    browserName: 'chromium',
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    httpCredentials,
    trace: authFile ? 'off' : 'retain-on-failure',
    video: 'off',
    screenshot: 'only-on-failure',
  },
  projects: Object.entries(VIEWPORTS).flatMap(([name, use]) => [
    { name, use: { ...use, theme: 'light' as const } },
    { name: `${name}-dark`, use: { ...use, theme: 'dark' as const } },
  ]),
});
